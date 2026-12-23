import express from 'express';
import {rateLimit} from 'express-rate-limit';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {readFileSync, realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {applyPatch, blankQuote, missing, totals} from './quote.js';
import {openStore, digest, token, passwordHash, passwordMatches} from './store.js';
import {extract} from './assistant.js';
import {makePdf, readWorkbook} from './documents.js';
import {rateWorkbook} from './rate-workbook.js';

const accessKinds = ['pdf', 'screenshot', 'recording'];
const routes = ['/quotation', '/login', '/admin', '/admin/login', '/admin/workbook', '/permissions', '/activity'];
const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const day = 86_400_000;

function validate(condition, message, status = 400) {
  if (condition) return;
  throw Object.assign(new Error(message), {status});
}

function requiredText(value, limit, message) {
  validate(typeof value === 'string' && value.trim() && value.trim().length <= limit, message);
  return value.trim();
}

function account(payload) {
  const name = requiredText(payload.name, 100, 'Enter a name.');
  const email = requiredText(payload.email, 254, 'Enter an email address.').toLowerCase();
  validate(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Enter a valid email address.');
  return {name, email};
}

function newPassword(value) {
  validate(typeof value === 'string' && value.length >= 14 && value.length <= 128, 'Use 14 to 128 characters for the password.');
  return passwordHash(value);
}

function viewQuote(row) {
  const data = JSON.parse(row.data);
  return {...row, data, messages: JSON.parse(row.messages), missing: missing(data), totals: totals(data)};
}

export function createApp(env = process.env) {
  const directory = resolve(env.DATA_DIR || './data');
  const store = openStore(directory);
  const rates = rateWorkbook(store);
  const {get, run, all, activity, transaction} = store;
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://127.0.0.1:8181');
  const secure = origin.protocol === 'https:';
  const cookieName = secure ? '__Host-p3q-session' : 'p3q-session';
  const app = express();
  const dummyPassword = passwordHash(token());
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
    windowMs: 15 * 60_000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false,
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

  app.post('/api/activate', authenticationLimit, (req, res) => {
    const code = requiredText(req.body.token, 100, 'Enter the invitation code.');
    const role = req.body.role ?? 'employee';
    validate(['employee', 'admin'].includes(role), 'Choose a sign-in portal.');
    let user;
    transaction(() => {
      const hash = digest(code);
      user = get('SELECT users.* FROM invites JOIN users ON users.id = invites.user_id WHERE hash = ? AND expires > ? AND active = 1 AND role = ?', hash, Date.now(), role);
      validate(user && !user.password, 'Invitation is invalid or expired.', 403);
      run('UPDATE users SET password = ? WHERE id = ?', newPassword(req.body.password), user.id);
      run('DELETE FROM invites WHERE user_id = ?', user.id);
      activity(user, null, role === 'admin' ? 'Administrator account activated' : 'Employee account activated');
    });
    session(res, user);
  });

  app.post('/api/login/:role', authenticationLimit, (req, res) => {
    const email = requiredText(req.body.email, 254, 'Enter an email address.').toLowerCase();
    validate(typeof req.body.password === 'string' && req.body.password.length <= 128, 'Enter a password.');
    const user = get('SELECT * FROM users WHERE email = ? AND role = ? AND active = 1', email, req.params.role);
    validate(passwordMatches(req.body.password, user?.password || dummyPassword) && user?.password, 'Email or password is incorrect for this portal.', 401);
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

  function saveQuote(row, data, messages, revision) {
    validate(revision === row.revision, 'This quotation changed. Reload it and try again.', 409);
    const result = run('UPDATE quotes SET data = ?, messages = ?, revision = revision + 1, updated = CURRENT_TIMESTAMP WHERE id = ? AND revision = ?',
      JSON.stringify(data), JSON.stringify(messages.slice(-60)), row.id, row.revision);
    validate(result.changes === 1, 'This quotation changed. Reload it and try again.', 409);
  }

  app.get('/api/quotes', (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const query = "SELECT quotes.id, number, status, updated, json_extract(data, '$.client') AS client, users.name AS owner FROM quotes JOIN users ON users.id = quotes.owner";
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    res.json(all(query + ' WHERE (? OR quotes.owner = ?) AND (instr(lower(number),lower(?)) > 0 OR instr(lower(json_extract(data, \'$.client\')),lower(?)) > 0 OR ? = \'\') ORDER BY updated DESC, seq DESC LIMIT 150',
      Number(isAdmin), req.user.id, search, search, search));
  });

  app.post('/api/quotes', (req, res) => {
    const source = req.body?.source && get('SELECT * FROM quotes WHERE id = ? AND (owner = ? OR ?)', req.body.source, req.user.id, Number(req.user.role === 'admin'));
    validate(!req.body?.source || source, 'Source quotation not found.', 404);
    const id = randomUUID();
    transaction(() => {
      const {lastInsertRowid} = run('INSERT INTO quotes (id,owner,data) VALUES (?,?,?)', id, req.user.id, source?.data || JSON.stringify(blankQuote()));
      const number = 'Q-' + new Date().getUTCFullYear() + '-' + String(lastInsertRowid).padStart(3, '0');
      run('UPDATE quotes SET number = ? WHERE id = ?', number, id);
      activity(req.user, id, source ? 'Prior quotation copied' : 'Draft created', source?.number || '');
    });
    res.status(201).json(viewQuote(get('SELECT * FROM quotes WHERE id = ?', id)));
  });

  app.get('/api/quotes/:id', (req, res) => res.json(viewQuote(quoteFor(req))));
  app.get('/api/rates', (req, res) => res.json(rates.published(req.query.q)));

  app.post('/api/quotes/:id/rate', (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
    const {code, version, quantity, revision} = req.body;
    const published = rates.published();
    validate(version === published.version, 'Published rates changed. Open the rate picker again.', 409);
    const rate = published.rows.find(item => item.code === code);
    validate(rate, 'This rate is no longer available.', 404);
    const current = JSON.parse(row.data);
    const label = rate.description + ' / ' + rate.unit;
    const data = applyPatch(current, {items: [...current.items, {description: label.length <= 240 ? label : rate.description, quantity, rate: rate.rate}]});
    const messages = [...JSON.parse(row.messages), {role: 'assistant', text: 'Added ' + rate.code + ' from the published rate workbook (version ' + version + ').'}];
    transaction(() => {
      saveQuote(row, data, messages, revision);
      activity(req.user, row.id, 'Published rate added to quotation', rate.code + ' · Version ' + version);
    });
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

  app.post('/api/quotes/:id/chat', async (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
    validate(row.revision === req.body.revision, 'This quotation changed. Reload it and try again.', 409);
    const message = requiredText(req.body.message, 10_000, 'Enter up to 10,000 characters.');
    validate(activeChats < 3, 'The assistant is busy. Try again in a moment.', 429);
    activeChats += 1;
    try {
      const current = JSON.parse(row.data);
      const {data, source} = await extract(message, current, env);
      const pending = missing(data);
      const changed = JSON.stringify(current) !== JSON.stringify(data);
      const reply = (changed ? 'I updated the quotation.' : 'I found no changes to apply.') + ' ' +
        (pending.length ? 'Please provide ' + pending.join(', ') + '.' : 'All required details are present. Check the preview before submitting for review.');
      saveQuote(row, data, [...JSON.parse(row.messages), {role: 'user', text: message}, {role: 'assistant', text: reply, source}], req.body.revision);
      res.json(viewQuote(quoteFor(req)));
    } finally {
      activeChats -= 1;
    }
  });

  app.post('/api/quotes/:id/workbook', express.raw({type: 'application/octet-stream', limit: '1mb'}), async (req, res) => {
    const row = quoteFor(req);
    canEdit(row, req.user);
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
    activity(req.user, row.id, allowed ? 'Quotation PDF downloaded' : 'Quotation PDF download denied', '', !allowed);
    validate(allowed, 'An active PDF permission is required for this quotation.', 403);
    const doc = makePdf(viewQuote(row), env);
    res.type('pdf').attachment(row.number + '.pdf');
    doc.pipe(res);
    doc.end();
  });

  app.get('/api/activity', (req, res) => res.json(all('SELECT activity.*, users.name, quotes.number FROM activity JOIN users ON users.id = actor LEFT JOIN quotes ON quotes.id = quote_id WHERE (? OR actor = ?) ORDER BY activity.seq DESC LIMIT 150',
    Number(req.user.role === 'admin'), req.user.id)));

  app.use('/api/admin', (req, _, next) => {
    validate(req.user.role === 'admin', 'Administrator access required.', 403);
    next();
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
    res.json(all('SELECT id, name, email, role, active, (password IS NOT NULL) AS activated FROM users WHERE id NOT IN (SELECT user_id FROM removed_users) ORDER BY name')));

  app.post('/api/admin/invite', (req, res) => {
    const {name, email} = account(req.body);
    const role = req.body.role ?? 'employee';
    validate(['admin', 'employee'].includes(role), 'Choose a valid role.');
    validate(!email.endsWith('@removed.p3q.invalid'), 'Use your work email.');
    const prior = get('SELECT * FROM users WHERE email = ?', email);
    validate(!prior || (prior.role === role && prior.active && !prior.password), 'An account already uses this email.', 409);
    const id = prior?.id || randomUUID();
    const invite = token();
    transaction(() => {
      if (!prior) run('INSERT INTO users (id,name,email,role) VALUES (?,?,?,?)', id, name, email, role);
      else run('UPDATE users SET name = ? WHERE id = ?', name, id);
      run('DELETE FROM invites WHERE user_id = ?', id);
      run('INSERT INTO invites VALUES (?,?,?)', digest(invite), id, Date.now() + day);
      activity(req.user, null, role === 'admin' ? 'Administrator invited' : 'Employee invited', email);
    });
    res.status(201).json({invite, role});
  });

  function revokeAccountAccess(id) {
    run('DELETE FROM sessions WHERE user_id = ?', id);
    run('DELETE FROM invites WHERE user_id = ?', id);
    run("UPDATE access SET status = 'Revoked', expires = NULL WHERE user_id = ? AND status IN ('Approved','Pending')", id);
  }

  app.post('/api/admin/users/:id/status', (req, res) => {
    const user = get("SELECT * FROM users WHERE id = ? AND role = 'employee' AND id NOT IN (SELECT user_id FROM removed_users)", req.params.id);
    validate(user, 'Employee not found.', 404);
    validate(typeof req.body.active === 'boolean', 'Choose whether the employee is active.');
    transaction(() => {
      run('UPDATE users SET active = ? WHERE id = ?', Number(req.body.active), user.id);
      if (!req.body.active) revokeAccountAccess(user.id);
      activity(req.user, null, req.body.active ? 'Employee enabled' : 'Employee disabled', user.email);
    });
    res.json({active: req.body.active});
  });

  app.delete('/api/admin/users/:id', (req, res) => {
    transaction(() => {
      const user = get('SELECT * FROM users WHERE id = ? AND id NOT IN (SELECT user_id FROM removed_users)', req.params.id);
      validate(user, 'Account not found.', 404);
      validate(user.id !== req.user.id, 'Another active administrator must remove your account.', 409);
      if (user.role === 'admin' && user.active && user.password) {
        const other = get("SELECT 1 FROM users WHERE role = 'admin' AND active = 1 AND password IS NOT NULL AND id <> ?", user.id);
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
  app.listen(port, '127.0.0.1', () => console.log('P3Q Operations listening on loopback port ' + port));
}
