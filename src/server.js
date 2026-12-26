import {isConversation, salesConversation} from './conversation.js';
import express from 'express';
import {rateLimit} from 'express-rate-limit';
import {createHmac, randomInt, randomUUID, timingSafeEqual} from 'node:crypto';
import {resolve} from 'node:path';
import {readFileSync, realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {applyPatch, blankQuote, fields, missing, paymentPlan, totals} from './quote.js';
import {openStore, digest, token, passwordHash} from './store.js';
import {extract, proposalNotes} from './assistant.js';
import {makePdf, readWorkbook} from './documents.js';
import {rateWorkbook} from './rate-workbook.js';
import {workbookRequest} from './rate-chat.js';
import {knowledgeStore, knowledgeSummary} from './knowledge-base.js';
import {retrieveQuotation} from './knowledge-chat.js';
import {leadRegister, leadDetails, localDetails, nextLeadQuestion} from './leads.js';
import {workbookAnswer} from './workbook-answer.js';
import {guidedQuote} from './sales-guide.js';
import {createMailer} from './mail.js';
import {scheduleSnapshots} from './backup.js';

const accessKinds = ['pdf', 'screenshot', 'recording'];
const routes = ['/quotation', '/login', '/admin', '/admin/login', '/admin/workbook', '/leads', '/permissions', '/activity'];
const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const day = 86_400_000;
const codeLifetime = 10 * 60_000;
const codeWindow = 15 * 60_000;
const codeCooldown = 60_000;

function validate(condition, message, status = 400) {
  if (condition) return;
  throw Object.assign(new Error(message), {status});
}

function requiredText(value, limit, message) {
  validate(typeof value === 'string' && value.trim() && value.trim().length <= limit, message);
  return value.trim();
}

function emailAddress(value) {
  const email = requiredText(value, 254, 'Enter an email address.').toLowerCase();
  validate(/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email), 'Enter a valid email address.');
  return email;
}

function account(payload) {
  return {name: requiredText(payload.name, 100, 'Enter a name.'), email: emailAddress(payload.email)};
}

function newPassword(value) {
  validate(typeof value === 'string' && value.length >= 14 && value.length <= 128, 'Use 14 to 128 characters for the password.');
  return passwordHash(value);
}

function viewQuote(row) {
  const data = JSON.parse(row.data);
  return {...row, data, messages: JSON.parse(row.messages), missing: missing(data), totals: totals(data), schedule: paymentPlan(data)};
}

export function createApp(env = process.env, mailer = createMailer(env)) {
  const directory = resolve(env.DATA_DIR || './data');
  const store = openStore(directory);
  const rates = rateWorkbook(store);
  const knowledge = knowledgeStore(store);
  const leads = leadRegister(store);
  const {get, run, all, activity, transaction} = store;
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://127.0.0.1:8181');
  const secure = origin.protocol === 'https:';
  const cookieName = secure ? '__Host-p3q-session' : 'p3q-session';
  const app = express();
  let activeChats = 0;

  app.disable('x-powered-by');
  if (secure) app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'display-capture=(), camera=()',
      'X-Content-Type-Options': 'nosniff',
    });
    if (!['GET', 'HEAD'].includes(req.method)) {
      validate(req.get('origin') === origin.origin, 'Request origin was rejected.', 403);
    }
    next();
  });
  app.use(express.json({limit: '250kb'}));
  app.use(express.static(publicDir, {index: false}));
  app.get('/', (_, res) => res.redirect('/quotation'));
  app.get(routes, (_, res) => res.sendFile('index.html', {root: publicDir}));
  app.get('/api/health', (_, res) => res.json({status: get('SELECT 1 AS up').up ? 'ok' : 'unavailable'}));

  const authenticationLimit = rateLimit({
    windowMs: codeWindow, limit: 40, standardHeaders: 'draft-8', legacyHeaders: false,
    message: {error: 'Too many authentication attempts. Try again in 15 minutes.'},
  });
  const cookieOptions = {httpOnly: true, secure, sameSite: 'strict', path: '/'};
  function session(res, user) {
    const value = token();
    run('INSERT INTO sessions VALUES (?,?,?)', digest(value), user.id, Date.now() + day);
    res.cookie(cookieName, value, {...cookieOptions, maxAge: day});
    res.json({id: user.id, name: user.name, email: user.email, role: user.role});
  }

  app.post('/api/setup', authenticationLimit, (req, res) => {
    const {name, email} = account(req.body);
    const setupToken = requiredText(req.body.token, 100, 'Enter the setup code.');
    transaction(() => {
      validate(!get("SELECT 1 FROM users WHERE role = 'admin'"), 'Administrator setup is closed.', 403);
      let setup;
      try {
        setup = JSON.parse(readFileSync(resolve(directory, 'setup.json'), 'utf8'));
      } catch {
        validate(false, 'Administrator setup requires a valid server-issued code.', 403);
      }
      validate(setup.expires > Date.now() && setup.hash === digest(setupToken), 'The setup code is invalid or expired.', 403);
      const user = {id: randomUUID(), name, email, role: 'admin'};
      run('INSERT INTO users (id,name,email,role,password) VALUES (?,?,?,?,?)', user.id, name, email, user.role, newPassword(req.body.password));
      activity(user, null, 'Administrator account activated');
    });
    session(res, get('SELECT * FROM users WHERE email = ?', email));
  });

  function loginAccount(req) {
    validate(mailer && env.OTP_SECRET?.length >= 32, 'Email sign-in is temporarily unavailable.', 503);
    validate(['employee', 'admin'].includes(req.params.role), 'Choose a sign-in portal.');
    const email = emailAddress(req.body.email);
    return get('SELECT id, name, email, role FROM users WHERE email = ? AND role = ? AND active = 1', email, req.params.role);
  }

  function signInLink(role) {
    return new URL(role === 'admin' ? '/admin' : '/login', origin).href;
  }

  function codeHash(user, code) {
    return createHmac('sha256', env.OTP_SECRET).update(user.id + ':' + code).digest('hex');
  }

  app.post('/api/login/:role/request', authenticationLimit, (req, res) => {
    const user = loginAccount(req);
    res.status(202).json({message: 'If this email is enabled for this portal, a sign-in code will arrive shortly.'});
    if (!user) return;
    const now = Date.now();
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const hash = codeHash(user, code);
    const accepted = transaction(() => {
      const prior = get('SELECT requested, window_start, sent FROM login_codes WHERE user_id = ?', user.id);
      const sameWindow = prior && now - prior.window_start < codeWindow;
      if (prior && (now - prior.requested < codeCooldown || (sameWindow && prior.sent >= 5))) return false;
      run(`INSERT INTO login_codes (user_id, hash, expires, requested, window_start, sent) VALUES (?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET hash=excluded.hash, expires=excluded.expires,
        requested=excluded.requested, window_start=excluded.window_start, sent=excluded.sent, attempts=0`,
      user.id, hash, now + codeLifetime, now, sameWindow ? prior.window_start : now, sameWindow ? prior.sent + 1 : 1);
      return true;
    });
    if (!accepted) return;
    mailer.send({
      to: user.email,
      subject: 'P3Q Operations sign-in code',
      text: 'Your P3Q Operations sign-in code is ' + code + '.\n\nEnter it on the sign-in page you already have open. ' +
        'It expires in 10 minutes and can be used once.\n\nIf you did not request this code, you can ignore this email.',
    }).then(() => {
      console.info('P3Q sign-in code accepted by SMTP', user.role);
    }).catch(error => {
      run('UPDATE login_codes SET expires = 0 WHERE user_id = ? AND hash = ?', user.id, hash);
      console.warn('P3Q sign-in code email delivery failed', user.role, Number(error.responseCode) || '');
    });
  });

  app.post('/api/login/:role/verify', authenticationLimit, (req, res) => {
    const user = loginAccount(req);
    const code = requiredText(req.body.code, 6, 'Enter the six-digit code.');
    validate(/^\d{6}$/.test(code), 'Enter the six-digit code.');
    const verified = user && transaction(() => {
      const pending = get('SELECT hash, expires, attempts FROM login_codes WHERE user_id = ?', user.id);
      if (!pending || pending.expires <= Date.now() || pending.attempts >= 5) return false;
      const valid = timingSafeEqual(Buffer.from(codeHash(user, code), 'hex'), Buffer.from(pending.hash, 'hex'));
      if (!valid) {
        run('UPDATE login_codes SET attempts = attempts + 1 WHERE user_id = ?', user.id);
        return false;
      }
      run('UPDATE login_codes SET expires = 0 WHERE user_id = ?', user.id);
      const result = run('INSERT OR IGNORE INTO email_verified_users (user_id) VALUES (?)', user.id);
      if (result.changes) activity(user, null, 'Account email verified');
      return true;
    });
    validate(verified, 'The code is invalid or expired. Request a new code if needed.', 401);
    run('DELETE FROM sessions WHERE expires <= ?', Date.now());
    session(res, user);
  });

  app.use('/api', (req, _, next) => {
    const raw = req.headers.cookie?.split(/;\s*/).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    req.sessionHash = raw ? digest(raw) : null;
    req.user = req.sessionHash && get('SELECT users.id, name, email, role FROM sessions JOIN users ON users.id = sessions.user_id WHERE hash = ? AND expires > ? AND active = 1', req.sessionHash, Date.now());
    validate(req.user, 'Sign in to continue.', 401);
    next();
  });
  app.get('/api/me', (req, res) => res.json(req.user));
  app.post('/api/logout', (req, res) => {
    run('DELETE FROM sessions WHERE hash = ?', req.sessionHash);
    res.clearCookie(cookieName, cookieOptions).status(204).end();
  });

  function quoteFor(req) {
    const row = get('SELECT * FROM quotes WHERE id = ?', req.params.id);
    validate(row && (row.owner === req.user.id || req.user.role === 'admin'), 'Quotation not found.', 404);
    return row;
  }

  function canEdit(row, user) {
    validate(row.owner === user.id, 'Only the quotation owner can edit it.', 403);
    validate(['Draft', 'Changes requested'].includes(row.status), 'This quotation is locked for review or has been approved.', 409);
  }

  function saveQuote(row, data, messages, revision, leadPatch = null) {
    validate(revision === row.revision, 'This quotation changed. Reload it and try again.', 409);
    store.transaction(() => {
      const result = run('UPDATE quotes SET data = ?, messages = ?, revision = revision + 1, updated = CURRENT_TIMESTAMP WHERE id = ? AND revision = ?',
        JSON.stringify(data), JSON.stringify(messages), row.id, row.revision);
      validate(result.changes === 1, 'This quotation changed. Reload it and try again.', 409);
      const previous = JSON.parse(row.messages);
      const latest = messages.length > previous.length && messages.at(-2)?.role === 'user' ? messages.at(-2).text : '';
      const owner = get('SELECT id, name, role FROM users WHERE id = ?', row.owner);
      leads.syncQuote(row, data, owner, latest, leadPatch);
    });
  }

  app.use('/api/leads', (req, res, next) => {
    validate(req.user.role === 'admin', 'Only administrators can open the lead register.', 403);
    next();
  });
  app.delete('/api/leads/:id', (req, res) => {
    validate(req.user.role === 'admin', 'Only an admin can delete a lead.', 403);
    transaction(() => {
      const lead = leads.find(req.params.id, req.user);
      validate(req.body.revision === lead.revision, 'This lead changed. Reload it before deleting.', 409);
      run('DELETE FROM lead_members WHERE lead_id = ?', lead.id);
      run('DELETE FROM lead_events WHERE lead_id = ?', lead.id);
      run('DELETE FROM leads WHERE id = ?', lead.id);
      activity(req.user, null, 'Lead permanently deleted', lead.id);
    });
    res.json({deleted: true});
  });

  app.get('/api/leads', (req, res) => res.json(leads.list(req.user)));
  app.post('/api/leads', (req, res) => {
    const client = requiredText(req.body.client, 160, 'Enter the client or company name.');
    res.status(201).json(leads.create(client, req.user));
  });
  app.patch('/api/leads/:id', (req, res) => {
    const lead = leads.find(req.params.id, req.user);
    const {revision, fields} = req.body;
    validate(revision === lead.revision, 'This lead changed. Reload it and try again.', 409);
    validate(fields && typeof fields === 'object' && !Array.isArray(fields), 'Enter lead fields.');
    const entries = Object.entries(fields);
    validate(entries.length > 0 && entries.length <= 100, 'Change at least one field.');
    const patch = {};
    for (const [label, value] of entries) {
      validate(/^[A-Za-z0-9][A-Za-z0-9 ]{0,59}$/.test(label) && !['constructor','prototype','company','client'].includes(label.toLowerCase()), 'Choose a different field name.');
      patch[label] = requiredText(value, 500, 'Enter a value of up to 500 characters.');
    }
    const count = new Set([...Object.keys(lead.data.fields), ...Object.keys(patch)]).size;
    validate(count <= 100, 'A lead can have up to 100 fields.');
    res.json(leads.update(lead.id, req.user, {fields: patch}, 'Edited ' + Object.keys(patch).join(', '), 'lead sheet', revision));
  });
  app.get('/api/leads/:id/detail', (req, res) => {
    const lead = leads.find(req.params.id, req.user);
    res.json({lead, question: nextLeadQuestion(lead), events: leads.events(lead.id, req.user)});
  });
  app.get('/api/leads/:id/events', (req, res) => res.json(leads.events(req.params.id, req.user)));
  app.post('/api/leads/:id/chat', async (req, res) => {
    const lead = leads.find(req.params.id, req.user);
    const message = requiredText(req.body.message, 10_000, 'Enter up to 10,000 characters.');
    validate(req.body.revision === lead.revision, 'This lead changed. Reload it and try again.', 409);
    validate(activeChats < 3, 'The assistant is busy. Try again in a moment.', 429);
    activeChats++;
    try {
      const patch = await leadDetails(message, env, lead);
      const updated = leads.update(lead.id, req.user, patch, message, 'lead chat', req.body.revision);
      res.json({lead: updated, question: nextLeadQuestion(updated), events: leads.events(lead.id, req.user)});
    } finally {
      activeChats--;
    }
  });
  app.get('/api/leads/export', async (req, res) => {
    validate(req.user.role === 'admin', 'Administrator access required.', 403);
    res.attachment('P3Q Lead Register.xlsx').type(leads.contentType).send(await leads.exportXlsx(req.user));
  });
  app.get('/api/quotes', (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const query = "SELECT quotes.id, number, status, updated, json_extract(data, '$.client') AS client, users.name AS owner FROM quotes JOIN users ON users.id = quotes.owner";
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const terms = search.split(/\s+/).filter(Boolean).slice(0, 10);
    const filters = terms.map(() => "instr(lower(number || ' ' || data || ' ' || messages), lower(?)) > 0");
    const where = ['(? OR quotes.owner = ?)', ...filters].join(' AND ');
    res.json(all(query + ' WHERE ' + where + ' ORDER BY updated DESC, seq DESC LIMIT 150',
      Number(isAdmin), req.user.id, ...terms));
  });

  app.post('/api/quotes', (req, res) => {
    validate(!req.body?.source, 'Copying is disabled. Open the original conversation.', 409);
    const id = randomUUID();
    transaction(() => {
      const {lastInsertRowid} = run('INSERT INTO quotes (id,owner,data) VALUES (?,?,?)', id, req.user.id, JSON.stringify(blankQuote()));
      const number = 'Q-' + new Date().getUTCFullYear() + '-' + String(lastInsertRowid).padStart(3, '0');
      run('UPDATE quotes SET number = ? WHERE id = ?', number, id);
      activity(req.user, id, 'Draft created', '');
    });
    res.status(201).json(viewQuote(get('SELECT * FROM quotes WHERE id = ?', id)));
  });

  app.get('/api/quotes/:id', (req, res) => {
    const quote = viewQuote(quoteFor(req));
    const original = get(`SELECT q.id, q.number FROM activity a JOIN quotes q ON q.number = a.detail
      WHERE a.quote_id = ? AND a.event = 'Prior quotation copied' AND (q.owner = ? OR ?)
      ORDER BY a.seq LIMIT 1`, quote.id, req.user.id, Number(req.user.role === 'admin'));
    res.json({...quote, original});
  });
  app.get('/api/rates', (req, res) => res.json(rates.published(req.query.q)));
  app.get('/api/knowledge/regions', (_, res) => res.json((knowledge.current()?.regions || [])
    .filter(region => region.region !== 'INTL').map(({name, currency}) => ({name, currency}))));
  app.post('/api/quotes/:id/region', (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
    const region = knowledge.current()?.regions.find(item => item.name === req.body.country && item.region !== 'INTL');
    validate(region, 'Choose a country from the pricing knowledge base.');
    const data = JSON.parse(row.data);
    validate(!data.items.length || (data.currency || 'INR') === region.currency,
      'Start a new quotation to use a different currency.', 409);
    data.knowledge = {...data.knowledge, region: region.region, country: region.name, needsReview: false};
    if (!data.items.length) data.currency = region.currency;
    saveQuote(row, data, JSON.parse(row.messages), req.body.revision);
    res.json(viewQuote(quoteFor(req)));
  });

  function addPublishedRate(row, user, {rate, version, quantity, revision, message}) {
    const current = JSON.parse(row.data);
    validate((current.currency || 'INR') === 'INR', 'The rate workbook uses INR. Choose an INR draft to add these rates.', 409);
    const label = rate.description + ' / ' + rate.unit;
    const data = applyPatch(current, {items: [...current.items, {description: label.length <= 240 ? label : rate.description, quantity, rate: rate.rate}]});
    const messages = JSON.parse(row.messages);
    if (message) messages.push({role: 'user', text: message});
    messages.push({role: 'assistant', text: 'Added ' + rate.code + ' from the published rate workbook (version ' + version + ').', source: 'workbook'});
    transaction(() => {
      saveQuote(row, data, messages, revision);
      activity(user, row.id, 'Published rate added to quotation', rate.code + ' · Version ' + version);
    });
  }

  app.post('/api/quotes/:id/rate', (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
    const {code, version, quantity, revision} = req.body;
    const published = rates.published();
    validate(version === published.version, 'Published rates changed. Open the rate picker again.', 409);
    const rate = published.rows.find(item => item.code === code);
    validate(rate, 'This rate is no longer available.', 404);
    addPublishedRate(row, req.user, {rate, version, quantity, revision});
    res.json(viewQuote(quoteFor(req)));
  });

  app.patch('/api/quotes/:id', (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
    validate(req.body.data && typeof req.body.data === 'object' && !Array.isArray(req.body.data), 'Quotation data is required.');
    const data = applyPatch(JSON.parse(row.data), req.body.data);
    saveQuote(row, data, JSON.parse(row.messages), req.body.revision);
    res.json(viewQuote(quoteFor(req)));
  });

  app.post('/api/quotes/:id/proposal', async (req,res) => {
    const row = quoteFor(req);
    canEdit(row,req.user);
    validate(row.revision === req.body.revision, 'Reload the latest quote before drafting.',409);
    const data = JSON.parse(row.data);
    validate(data.items.length, 'Add the priced work first.');
    validate(activeChats < 3, 'The assistant is busy. Try again shortly.',429);
    activeChats++;
    try {
      const draft = await proposalNotes(data,JSON.parse(row.messages),env);
      validate(draft, 'The assistant could not draft the proposal. You can still edit the sections by hand.',503);
      res.json(draft.value);
    } finally {
      activeChats--;
    }
  });

  app.post('/api/quotes/:id/chat', async (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
    const {revision} = req.body;
    validate(row.revision === revision, 'This quotation changed. Reload it and try again.', 409);
    const message = requiredText(req.body.message, 10_000, 'Enter up to 10,000 characters.');
    const current = JSON.parse(row.data);
    const base = knowledge.current();
    const conversation = env.AI_ORDER !== 'local' && env.NVIDIA_API_KEY && env.NVIDIA_MODEL &&
      isConversation(message,current) && !/\bfrom (?:the )?(?:rate )?workbook\b/i.test(message);
    const entries = message.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const labels = {goal:'objective', 'first look':'firstLook', team:'team', technology:'technology', support:'support',
      'running costs':'runningCosts', 'client questions':'clientQuestions', 'payment milestones':'milestones',
      deliverables:'deliverables', assumptions:'assumptions', exclusions:'exclusions', title:'title',
      validity:'validity', delivery:'delivery', 'payment terms':'payment', notes:'notes'};
    const changes = {};
    let recognized = 0;
    for (const line of entries) {
      const parts = line.match(/^([^:]+):\s*(.+)$/);
      if (!parts || !Object.hasOwn(labels, parts[1].toLowerCase())) break;
      const key = labels[parts[1].toLowerCase()];
      if (key in changes) break;
      changes[key] = /^remove$/i.test(parts[2]) ? '' : ['milestones','clientQuestions'].includes(key)
        ? parts[2].replace(/\s*;\s*/g, '\n') : parts[2];
      recognized++;
    }
    if (!conversation && recognized && recognized === entries.length) {
      const next = applyPatch(JSON.parse(row.data), changes);
      const summary = paymentPlan(next).map(part => part.label + ' · ' + part.percent + '% · ' +
        next.currency + ' ' + (part.value / 100).toLocaleString('en-IN')).join('\n');
      const reply = 'Updated ' + Object.keys(changes).map(key => fields[key]).join(', ') + '.' + (changes.milestones ? '\n' + summary : '');
      saveQuote(row, next, [...JSON.parse(row.messages), {role:'user', text:message}, {role:'assistant',text:reply}], revision);
      return res.json(viewQuote(quoteFor(req)));
    }
    const published = rates.published();
    const lookup = workbookRequest(message, published);
    const explicitWorkbook = /\bfrom\s+(?:the\s+)?(?:rate\s+)?workbook\b/i.test(message) ||
      published.rows.some(rate => message.toLowerCase().includes(rate.code.toLowerCase()));
    if (lookup && explicitWorkbook) {
      if (lookup.rate) {
        addPublishedRate(row, req.user, {rate: lookup.rate, version: published.version, quantity: lookup.quantity, revision, message});
      } else {
        const history = JSON.parse(row.messages);
        history.push({role: 'user', text: message}, {role: 'assistant', text: lookup.text, source: 'workbook'});
        saveQuote(row, JSON.parse(row.data), history, revision);
      }
      return res.json(viewQuote(quoteFor(req)));
    }
    const leadSignal = /\b(?:contact|email|phone|budget|timeline|requirements|lead|client|company)\b|@/i.test(message);
    const answer = conversation ? null : workbookAnswer(message, base, current);
    if (answer) {
      const reply = {role: 'assistant', source: 'knowledge', text: answer.text,
        references: answer.sources, knowledgeVersion: base?.version};
      saveQuote(row, answer.context ? {...current, knowledge: answer.context} : current,
        [...JSON.parse(row.messages), {role: 'user', text: message}, reply], revision);
      return res.json(viewQuote(quoteFor(req)));
    }
    validate(activeChats < 3, 'The assistant is busy. Try again in a moment.', 429);
    activeChats++;
    let master;
    try {
      master = conversation
        ? await salesConversation(message,base,current,JSON.parse(row.messages),env)
        : await guidedQuote(message, base, current, env, JSON.parse(row.messages));
    } finally {
      activeChats--;
    }
    if (master) {
      const reply = {role: 'assistant', source: 'quote-master', model: master.model, questionSource: master.questionSource, text: master.text,
        references: master.sources, knowledgeVersion: base?.version};
      saveQuote(row, master.data, [...JSON.parse(row.messages), {role: 'user', text: message}, reply], revision,
        master.data.client && leadSignal ? localDetails(message) : null);
      return res.json(viewQuote(quoteFor(req)));
    }
    const retrieved = retrieveQuotation(message, base, current);
    if (retrieved) {
      let data = current;
      if (retrieved.context) data = {...data, knowledge: retrieved.context};
      if (retrieved.item) {
        data = applyPatch(data, {currency: retrieved.currency, items: [...data.items, retrieved.item]});
      }
      const followup = retrieved.discovery?.[0] || null;
      const references = [...new Set([...(retrieved.sources || []), ...(followup ? [followup.ref] : [])])];
      const reply = {
        role: 'assistant', source: 'knowledge',
        text: retrieved.text + (followup ? '\n\n' + followup.question : ''),
        references, knowledgeVersion: base?.version,
      };
      const messages = [...JSON.parse(row.messages), {role: 'user', text: message}, reply];
      const leadPatch = current.client && leadSignal ? localDetails(message) : null;
      transaction(() => {
        saveQuote(row, data, messages, revision, leadPatch);
        if (retrieved.item) activity(req.user, row.id, 'Knowledge base rate added', 'Knowledge version ' + base.version + ' · ' + retrieved.currency);
      });
      return res.json(viewQuote(quoteFor(req)));
    }
    if (lookup) {
      const history = JSON.parse(row.messages);
      history.push({role: 'user', text: message}, {role: 'assistant', text: lookup.text, source: 'workbook'});
      saveQuote(row, current, history, revision);
      return res.json(viewQuote(quoteFor(req)));
    }
    validate(activeChats < 3, 'The assistant is busy. Try again in a moment.', 429);
    activeChats += 1;
    try {
      const {data, source} = await extract(message, current, env, JSON.parse(row.messages));
      const pending = missing(data);
      const changed = JSON.stringify(current) !== JSON.stringify(data);
      const reply = (changed ? 'I updated the quotation.' : 'I found no changes to apply.') + ' ' +
        (pending.length ? 'Please provide ' + pending.join(', ') + '.' : 'All required details are present. Check the preview before submitting for review.');
      const leadPatch = data.client && leadSignal ? localDetails(message) : null;
      saveQuote(row, data, [...JSON.parse(row.messages), {role: 'user', text: message}, {role: 'assistant', text: reply, source}], revision, leadPatch);
      res.json(viewQuote(quoteFor(req)));
    } finally {
      activeChats -= 1;
    }
  });

  app.post('/api/quotes/:id/workbook', express.raw({type: 'application/octet-stream', limit: '1mb'}), async (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
    validate((JSON.parse(row.data).currency || 'INR') === 'INR', 'Standard workbook imports use INR. Start an INR quotation before importing these rates.', 409);
    validate(Buffer.isBuffer(req.body) && req.body.length, 'Choose an .xlsx workbook.');
    const revision = Number(req.get('x-quote-revision'));
    validate(row.revision === revision, 'This quotation changed. Reload it and try again.', 409);
    const items = await readWorkbook(req.body);
    const data = applyPatch(JSON.parse(row.data), {items});
    const message = {role: 'assistant', text: 'I imported ' + items.length + ' item rows. Check the rates and commercial terms in the quotation preview.'};
    transaction(() => {
      saveQuote(row, data, [...JSON.parse(row.messages), message], revision);
      activity(req.user, row.id, 'Workbook imported', String(items.length) + ' line items');
    });
    res.json(viewQuote(quoteFor(req)));
  });

  app.post('/api/quotes/:id/submit', (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
    const pending = missing(JSON.parse(row.data));
    validate(!pending.length, 'Complete ' + pending.join(', ') + ' before requesting approval.');
    validate(row.revision === req.body.revision, 'This quotation changed. Reload it and try again.', 409);
    transaction(() => {
      run("UPDATE quotes SET status = 'In review', review = '', revision = revision + 1, updated = CURRENT_TIMESTAMP WHERE id = ?", row.id);
      activity(req.user, row.id, 'Quotation submitted for review', '', true);
    });
    res.json(viewQuote(quoteFor(req)));
  });

  app.get('/api/access', (req, res) => {
    res.json(all('SELECT access.*, quotes.number, users.name FROM access JOIN quotes ON quotes.id = quote_id JOIN users ON users.id = user_id WHERE (? OR user_id = ?) ORDER BY (access.status = ?) DESC, access.created DESC LIMIT 150',
      Number(req.user.role === 'admin'), req.user.id, 'Pending'));
  });

  app.post('/api/quotes/:id/access', (req, res) => {
    const row = quoteFor(req);
    const {kind} = req.body;
    const reason = requiredText(req.body.reason, 400, 'Explain why this access is needed.');
    validate(accessKinds.includes(kind), 'Choose an access type.');
    if (kind === 'pdf') validate(row.status === 'Approved', 'The quotation must be approved before requesting a PDF.', 409);
    validate(!get("SELECT 1 FROM access WHERE quote_id = ? AND user_id = ? AND kind = ? AND (status = 'Pending' OR (status = 'Approved' AND expires > ?))",
      row.id, req.user.id, kind, Date.now()), 'An open request or active grant already exists.', 409);
    transaction(() => {
      run('INSERT INTO access (id,quote_id,user_id,kind,reason) VALUES (?,?,?,?,?)', randomUUID(), row.id, req.user.id, kind, reason);
      activity(req.user, row.id, 'Access requested', kind, true);
    });
    res.status(201).json({status: 'Pending'});
  });

  app.get('/api/quotes/:id/pdf', (req, res) => {
    const row = quoteFor(req);
    validate(row.status === 'Approved', 'The quotation has not been approved.', 409);
    const allowed = req.user.role === 'admin' || get("SELECT 1 FROM access WHERE quote_id = ? AND user_id = ? AND kind = 'pdf' AND status = 'Approved' AND expires > ?",
      row.id, req.user.id, Date.now());
    activity(req.user, row.id, allowed ? 'Quotation PDF downloaded' : 'Quotation PDF download denied',
      req.query.document === 'questions' ? 'Client questions' : 'Quotation', !allowed);
    validate(allowed, 'An active PDF permission is required for this quotation.', 403);
    const questionsOnly = req.query.document === 'questions';
    const quote = viewQuote(row);
    validate(!questionsOnly || quote.data.clientQuestions, 'Add client questions first.');
    const doc = makePdf(quote, env, questionsOnly);
    const name = (quote.data.title || quote.data.client || row.number).replace(/[^a-zA-Z0-9 .()-]/g, ' ').trim() || row.number;
    res.type('pdf').attachment(name + (questionsOnly ? ' Client Questions.pdf' : ' Quotation.pdf'));
    doc.pipe(res);
    doc.end();
  });

  app.get('/api/activity', (req, res) => res.json(all('SELECT activity.*, users.name, quotes.number FROM activity JOIN users ON users.id = actor LEFT JOIN quotes ON quotes.id = quote_id WHERE (? OR actor = ?) ORDER BY activity.seq DESC LIMIT 150',
    Number(req.user.role === 'admin'), req.user.id)));

  app.use('/api/admin', (req, _, next) => {
    validate(req.user.role === 'admin', 'Administrator access required.', 403);
    next();
  });

  app.get('/api/admin/knowledge', (_, res) => res.json(knowledgeSummary(knowledge.current())));
  app.get('/api/admin/knowledge/pricing', (_, res) => res.json(knowledge.current()));
  app.put('/api/admin/knowledge/pricing', (req, res) =>
    res.json(knowledgeSummary(knowledge.updatePrices(req.body.prices, req.body.version, req.user))));
  app.post('/api/admin/knowledge', express.raw({type: 'application/octet-stream', limit: '1mb'}), async (req, res) => {
    validate(Buffer.isBuffer(req.body), 'Choose an .xlsx knowledge workbook.');
    res.status(201).json(knowledgeSummary(await knowledge.publish(req.body, req.query.name, req.user)));
  });

  app.get('/api/admin/rate-workbook', (_, res) => res.json(rates.adminView()));
  app.put('/api/admin/rate-workbook', (req, res) =>
    res.json(rates.save(req.body.rows, req.body.revision, req.user)));
  app.post('/api/admin/rate-workbook/publish', (req, res) =>
    res.json(rates.publish(req.body.revision, req.body.enabled, req.user)));
  app.post('/api/admin/rate-workbook/sources', express.raw({type: 'application/octet-stream', limit: '1mb'}), async (req, res) =>
    res.status(201).json(await rates.upload(req.body, req.query.name, req.user)));
  app.get('/api/admin/rate-workbook/sources/:id', (req, res) => {
    const source = rates.source(req.params.id);
    res.attachment(source.name).type(rates.contentType).send(source.bytes);
  });
  app.get('/api/admin/rate-workbook/sources/:id/sheet', async (req, res) =>
    res.json(await rates.sheet(req.params.id, req.query.name, req.query.mode === 'import')));
  app.get('/api/admin/rate-workbook/export', async (_, res) =>
    res.attachment('P3Q Quotation Rates.xlsx').type(rates.contentType).send(await rates.exportXlsx()));

  app.get('/api/admin/reviews', (_, res) =>
    res.json(all("SELECT quotes.id, number, users.name, json_extract(data, '$.client') AS client FROM quotes JOIN users ON users.id = owner WHERE status = 'In review' ORDER BY updated")));

  app.post('/api/admin/quotes/:id/review', (req, res) => {
    const row = quoteFor(req);
    validate(row.status === 'In review', 'This quotation is no longer in review.', 409);
    const status = req.body.status;
    validate(['Approved', 'Changes requested'].includes(status), 'Choose a review decision.');
    const note = status === 'Changes requested' ? requiredText(req.body.note, 400, 'Describe the changes needed.') : '';
    transaction(() => {
      run('UPDATE quotes SET status = ?, review = ?, revision = revision + 1, updated = CURRENT_TIMESTAMP WHERE id = ?', status, note, row.id);
      activity(req.user, row.id, 'Quotation ' + status.toLowerCase(), note);
    });
    res.json(viewQuote(quoteFor(req)));
  });

  app.post('/api/admin/access/:id', (req, res) => {
    const request = get('SELECT * FROM access WHERE id = ?', req.params.id);
    validate(request, 'Access request not found.', 404);
    const {decision} = req.body;
    const states = {approve: 'Approved', deny: 'Denied', revoke: 'Revoked'};
    validate(Object.hasOwn(states, decision), 'Choose an access decision.');
    validate(decision === 'revoke' ? request.status === 'Approved' : request.status === 'Pending', 'This access request has already been decided.', 409);
    const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 400) : '';
    const expires = decision === 'approve' ? Date.now() + day : null;
    transaction(() => {
      run('UPDATE access SET status = ?, expires = ?, note = ? WHERE id = ?', states[decision], expires, note, request.id);
      activity(req.user, request.quote_id, 'Access ' + states[decision].toLowerCase(), request.kind);
    });
    res.json({status: states[decision]});
  });

  app.get('/api/admin/users', (_, res) =>
    res.json(all('SELECT id, name, email, role, active, (password IS NOT NULL OR id IN (SELECT user_id FROM email_verified_users)) AS activated FROM users WHERE id NOT IN (SELECT user_id FROM removed_users) ORDER BY name')));

  app.post('/api/admin/invite', async (req, res) => {
    validate(mailer && env.OTP_SECRET?.length >= 32, 'Invitation email is temporarily unavailable.', 503);
    const {name, email} = account(req.body);
    const role = req.body.role ?? 'employee';
    validate(['admin', 'employee'].includes(role), 'Choose a valid role.');
    validate(!email.endsWith('@removed.p3q.invalid'), 'Use your work email.');
    const prior = get('SELECT * FROM users WHERE email = ?', email);
    validate(!prior || (prior.role === role && prior.active && !prior.password && !get('SELECT 1 FROM email_verified_users WHERE user_id = ?', prior.id)), 'An account already uses this email.', 409);
    const id = prior?.id || randomUUID();
    transaction(() => {
      if (!prior) run('INSERT INTO users (id,name,email,role) VALUES (?,?,?,?)', id, name, email, role);
      else run('UPDATE users SET name = ? WHERE id = ?', name, id);
      run('DELETE FROM invites WHERE user_id = ?', id);
    });
    const label = role === 'admin' ? 'administrator' : 'employee';
    try {
      await mailer.send({
        to: email,
        subject: 'Welcome to P3Q Operations',
        text: 'Hi ' + name + ',\n\nWelcome to P3Q Operations! Your ' + label + ' account is ready.\n\n' +
          'Open ' + signInLink(role) + ' and enter this email address. We’ll email you a six-digit code to sign in.\n\n' +
          'See you in the workspace,\nP3Q Operations',
      });
    } catch {
      activity(req.user, null, 'Invitation email failed', email);
      return res.status(502).json({error: 'The account was saved, but email delivery failed. Use the same name, email and role to resend.'});
    }
    activity(req.user, null, role === 'admin' ? 'Administrator invited' : 'Employee invited', email);
    res.status(201).json({role});
  });

  function revokeAccountAccess(id) {
    run('DELETE FROM sessions WHERE user_id = ?', id);
    run('DELETE FROM invites WHERE user_id = ?', id);
    run('DELETE FROM login_codes WHERE user_id = ?', id);
    run("UPDATE access SET status = 'Revoked', expires = NULL WHERE user_id = ? AND status IN ('Approved','Pending')", id);
  }

  app.post('/api/admin/users/:id/status', (req, res) => {
    validate(typeof req.body.active === 'boolean', 'Choose whether this account is active.');
    transaction(() => {
      const user = get('SELECT * FROM users WHERE id = ? AND id NOT IN (SELECT user_id FROM removed_users)', req.params.id);
      validate(user, 'Account not found.', 404);
      validate(user.id !== req.user.id, 'Another admin must disable your account.', 409);
      if (!req.body.active && user.role === 'admin' && user.active) {
        const other = get("SELECT 1 FROM users WHERE role = 'admin' AND active = 1 AND (password IS NOT NULL OR id IN (SELECT user_id FROM email_verified_users)) AND id <> ?", user.id);
        validate(other, 'Keep one active administrator.', 409);
      }
      run('UPDATE users SET active = ? WHERE id = ?', Number(req.body.active), user.id);
      if (!req.body.active) revokeAccountAccess(user.id);
      activity(req.user, null, (user.role === 'admin' ? 'Administrator' : 'Employee') + (req.body.active ? ' enabled' : ' disabled'), user.email);
    });
    res.json({active: req.body.active});
  });

  app.delete('/api/admin/users/:id', (req, res) => {
    transaction(() => {
      const user = get('SELECT * FROM users WHERE id = ? AND id NOT IN (SELECT user_id FROM removed_users)', req.params.id);
      validate(user, 'Account not found.', 404);
      validate(user.id !== req.user.id, 'Another active administrator must remove your account.', 409);
      if (user.role === 'admin' && user.active) {
        const other = get("SELECT 1 FROM users WHERE role = 'admin' AND active = 1 AND (password IS NOT NULL OR id IN (SELECT user_id FROM email_verified_users)) AND id <> ?", user.id);
        validate(other, 'The workspace must have an active administrator.', 409);
      }
      revokeAccountAccess(user.id);
      run('UPDATE users SET active = 0, password = NULL, email = ? WHERE id = ?', user.id + '@removed.p3q.invalid', user.id);
      run('INSERT INTO removed_users (user_id) VALUES (?)', user.id);
      activity(req.user, null, user.role === 'admin' ? 'Administrator removed' : 'Employee removed', user.email);
    });
    res.status(204).end();
  });

  app.use((_, res) => res.status(404).json({error: 'Not found.'}));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.code?.startsWith('ERR_SQLITE') || err instanceof TypeError) {
      console.error('Quotation request failed', err.code || err.name);
      return res.status(500).json({error: 'The server could not complete the request.'});
    }
    res.status(err.status || 400).json({error: err.message || 'The request was rejected.'});
  });
  return {app, db: store.db};
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {app} = createApp();
  const port = Number(process.env.PORT || 8181);
  app.listen(port, '127.0.0.1', () => {
    const directory = resolve(process.env.DATA_DIR || './data');
    scheduleSnapshots(directory, resolve(process.env.BACKUP_DIR || resolve(directory, '..', 'backups')));
    console.log('P3Q Operations listening on loopback port ' + port);
  });
}
