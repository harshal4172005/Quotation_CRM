import {randomUUID} from 'node:crypto';
import writeExcelFile from 'write-excel-file/node';
import {extractLeadDetails} from './assistant.js';

const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const key = value => normalize(value).replace(/\b\w/g, char => char.toUpperCase());
const clean = (value, limit = 500) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const safeLabel = value => {
  const label = key(clean(value, 60));
  return label && !['Constructor', 'Prototype', '__proto__'].includes(label) ? label : '';
};
const emailPattern = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/ig;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), {status}); };

export function localDetails(message) {
  const result = {fields: {}, contacts: []};
  const labels = [...message.matchAll(/(?:^|[\n;])\s*([A-Za-z][A-Za-z0-9 /_-]{0,55})\s*:\s*([^\n;]+)/g)];
  let contact = null;
  for (const [, raw, value] of labels) {
    const label = safeLabel(raw);
    if (['Client', 'Company', 'Client Name', 'Company Name'].includes(label)) result.client = value.trim();
    else if (['Contact', 'Contact Name'].includes(label)) {
      contact = {name: value.trim()};
      result.contacts.push(contact);
    } else if (['Email', 'Phone', 'Role', 'Contact Email', 'Contact Phone', 'Contact Role'].includes(label)) {
      if (!contact) { contact = {}; result.contacts.push(contact); }
      contact[label.replace(/^Contact /, '').toLowerCase()] = value.trim();
    } else if (label) result.fields[label] = value.trim();
  }
  if (!result.client) {
    const match = message.match(/\b(?:new lead for|switch to|quotation for|client is|company is)\s+([^\n;.!?]+?)(?=\s+(?:with|in|needs|wants|has)\b|[\n;.!?]|$)/i);
    if (match) result.client = match[1].trim();
  }
  if (!result.contacts.length && /^\s*[^\s@]+@[^\s@]+\s*$/.test(message)) {
    result.contacts.push({email: message.trim()});
  }
  return result;
}

function grounded(value, message) {
  const term = normalize(value);
  return Boolean(term && (' ' + normalize(message) + ' ').includes(' ' + term + ' '));
}

export async function leadDetails(message, env = process.env, lead = null) {
  const local = localDetails(message);
  const ai = await extractLeadDetails(message, env);
  const result = {fields: {...local.fields}, contacts: [...local.contacts]};
  if (local.client || grounded(ai?.client, message)) result.client = local.client || clean(ai.client, 160);
  for (const [label, value] of Object.entries(ai?.fields || {})) {
    const name = safeLabel(label);
    if (name && grounded(value, message) && !(name in result.fields)) result.fields[name] = clean(value);
  }
  if (!result.contacts.length && Array.isArray(ai?.contacts)) {
    for (const item of ai.contacts.slice(0, 20)) {
      const contact = {};
      for (const label of ['name', 'email', 'role', 'phone']) {
        if (grounded(item?.[label], message)) contact[label] = clean(item[label], 160);
      }
      if (contact.name || contact.email) result.contacts.push(contact);
    }
  }
  if (lead && !result.client && !Object.keys(result.fields).length && !result.contacts.length &&
    message.length <= 240 && !/[?\n:;]/.test(message) && !/^(?:hi|hello|ok|yes|no|unknown|not sure|skip|n\/a)[.! ]*$/i.test(message)) {
    const question = nextLeadQuestion(lead);
    if (question.startsWith('Who is the main contact')) result.contacts.push({name: message.trim()});
    else if (question.includes('work email') && [...message.matchAll(emailPattern)].length === 1) {
      result.contacts.push({email: [...message.matchAll(emailPattern)][0][0]});
    } else {
      const label = question.startsWith('What does this client need') ? 'Project' :
        question.startsWith('Which city') ? 'Location' : question.startsWith('Has the client shared') ? 'Budget' :
        question.startsWith('What timeline') ? 'Timeline' : question.startsWith('What is the next follow-up') ? 'Next Follow Up' : '';
      if (label) result.fields[label] = message.trim();
    }
  }
  return result;
}

function emptyData() { return {fields: {}, contacts: []}; }

function mergeData(data, patch) {
  const next = structuredClone(data);
  next.fields ||= {};
  next.contacts ||= [];
  for (const [label, value] of Object.entries(patch.fields || {}).slice(0, 100)) {
    const name = safeLabel(label);
    if (name && clean(value) && (name in next.fields || Object.keys(next.fields).length < 100)) next.fields[name] = clean(value);
  }
  for (const raw of (Array.isArray(patch.contacts) ? patch.contacts : []).slice(0, 20)) {
    const contact = Object.fromEntries(['name', 'email', 'role', 'phone'].map(label => [label, clean(raw?.[label], 160)]).filter(([, value]) => value));
    const active = next.contacts.find(existing => existing.id === next.activeContact);
    if (!contact.name && active && (!contact.email || !active.email || active.email.toLowerCase() === contact.email.toLowerCase())) {
      Object.assign(active, contact);
      continue;
    }
    if (!contact.name && !contact.email) continue;
    const email = contact.email?.toLowerCase();
    const matches = next.contacts.filter(existing => email && existing.email?.toLowerCase() === email ||
      contact.name && normalize(existing.name) === normalize(contact.name) &&
      (!email || !existing.email || existing.email.toLowerCase() === email));
    if (matches.length === 1) {
      Object.assign(matches[0], contact);
      next.activeContact = matches[0].id;
    } else if (!matches.length && next.contacts.length < 200) {
      const created = {id: randomUUID(), ...contact};
      next.contacts.push(created);
      next.activeContact = created.id;
    }
  }
  return next;
}

export function nextLeadQuestion(lead) {
  const {fields, contacts} = lead.data;
  if (!contacts.length) return 'Who is the main contact for ' + lead.client + '? Add their name and work email if available.';
  const active = contacts.find(contact => contact.id === lead.data.activeContact);
  if (active && !active.email) return 'What is ' + (active.name || 'this contact') + '’s work email, if available?';
  const questions = [
    [['Project', 'Project Type', 'Requirements', 'Scope'], 'What does this client need for the project?'],
    [['Location', 'Area', 'Country', 'City'], 'Which city or country is the project in?'],
    [['Budget', 'Budget Range'], 'Has the client shared a budget range?'],
    [['Timeline', 'Deadline', 'Delivery'], 'What timeline has the client requested?'],
    [['Next Follow Up', 'Follow Up', 'Next Step'], 'What is the next follow-up or action?'],
  ];
  return questions.find(([labels]) => !labels.some(label => fields[label]))?.[1] ||
    'What else should I record for this client or another contact?';
}

function registerSheet(sheet, headers, rows) {
  const columns = headers.map((label, index) => {
    const longest = rows.reduce((size, row) => Math.max(size, String(row[index] ?? '').length), 0);
    const limit = /Message|Brief|Requirements|Notes|Scope/.test(label) ? 68 : 46;
    const minimum = /Client|Owner|Contact|Created|Updated/.test(label) ? 26 : 19;
    return {width: Math.min(limit, Math.max(minimum, label.length + 7, longest + 5))};
  });
  const header = headers.map(value => ({value, fontWeight:'bold', color:'#FFFFFF',
    backgroundColor:'#182133', alignVertical:'center', height:32, wrap:true}));
  const data = rows.map((row, index) => {
    const values = row.map(value => String(value ?? ''));
    const lines = values.reduce((max, value, column) => {
      const capacity = Math.max(8, Math.floor(columns[column].width * .78));
      return Math.max(max, value.split(/\r?\n/).reduce((n, part) => n + Math.max(1, Math.ceil(part.length / capacity)), 0));
    }, 1);
    const height = Math.min(408, 14 + lines * 17);
    return values.map((value, column) => ({
      value, wrap:true, alignVertical:'center', color:'#192539',
      backgroundColor:index % 2 ? '#F1F5FA' : '#FFFFFF',
      ...(column === 0 ? {fontWeight:'bold', height} : {}),
    }));
  });
  return {sheet, data:[header, ...data], columns, stickyRowsCount:1, stickyColumnsCount:1,
    autoFilter:{from:{row:1,column:1},to:{row:rows.length+1,column:headers.length}}, orientation:'landscape'};
}

export function leadRegister(store) {
  const {get, all, run, transaction, activity} = store;
  const unpack = row => row && {...row, data: JSON.parse(row.data)};
  function find(id, user) {
    const row = get('SELECT * FROM leads WHERE id = ? AND (owner = ? OR ? OR id IN (SELECT lead_id FROM lead_members WHERE user_id = ?))',
      id, user.id, Number(user.role === 'admin'), user.id);
    if (!row) fail('Lead not found.', 404);
    return unpack(row);
  }
  function list(user) {
    return all('SELECT leads.*, users.name AS owner_name FROM leads JOIN users ON users.id = leads.owner WHERE owner = ? OR ? OR leads.id IN (SELECT lead_id FROM lead_members WHERE user_id = ?) ORDER BY updated DESC, client',
      user.id, Number(user.role === 'admin'), user.id).map(unpack);
  }
  function create(client, user) {
    client = clean(client, 160);
    if (!normalize(client)) fail('Enter the client or company name.');
    const existing = get('SELECT id FROM leads WHERE client_key = ?', normalize(client));
    if (existing) {
      try { return find(existing.id, user); }
      catch { fail('This client already has a lead. Ask an administrator for access.', 409); }
    }
    const id = randomUUID();
    run('INSERT INTO leads (id,owner,client_key,client,data) VALUES (?,?,?,?,?)', id, user.id, normalize(client), client, JSON.stringify(emptyData()));
    activity(user, null, 'Lead created', client);
    return find(id, user);
  }
  function update(id, user, patch, message, source, revision) {
    return transaction(() => {
      const lead = find(id, user);
      if (revision !== undefined && lead.revision !== revision) fail('This lead changed. Reload it and try again.', 409);
      if (patch.client && normalize(patch.client) !== normalize(lead.client)) fail('Choose the matching client before saving.', 409);
      const data = mergeData(lead.data, patch);
      run('UPDATE leads SET data = ?, revision = revision + 1, updated = CURRENT_TIMESTAMP WHERE id = ?', JSON.stringify(data), id);
      run('INSERT INTO lead_events (lead_id,actor,source,message,snapshot) VALUES (?,?,?,?,?)',
        id, user.id, source, clean(message, 10000), JSON.stringify(data));
      activity(user, null, 'Lead updated', lead.client);
      return find(id, user);
    });
  }
  function events(id, user) {
    find(id, user);
    return all('SELECT lead_events.seq, source, message, created, users.name FROM lead_events JOIN users ON users.id = actor WHERE lead_id = ? ORDER BY seq DESC', id);
  }
  function grant(id, user, email, enabled) {
    if (user.role !== 'admin') fail('Administrator access required.', 403);
    find(id, user);
    const member = get('SELECT id FROM users WHERE email = ? AND active = 1', clean(email, 254).toLowerCase());
    if (!member || typeof enabled !== 'boolean') fail('Choose an active account and access setting.');
    if (enabled) run('INSERT OR IGNORE INTO lead_members (lead_id,user_id) VALUES (?,?)', id, member.id);
    else run('DELETE FROM lead_members WHERE lead_id = ? AND user_id = ?', id, member.id);
    activity(user, null, enabled ? 'Lead access granted' : 'Lead access revoked', id + ' · ' + member.id, true);
  }
  function members(id, user) {
    find(id, user);
    if (user.role !== 'admin') fail('Administrator access required.', 403);
    return all('SELECT users.email, users.name FROM lead_members JOIN users ON users.id = user_id WHERE lead_id = ?', id);
  }
  function syncQuote(row, data, user, message = '', extracted = null) {
    const before = JSON.parse(row.data);
    if (!data.client || !normalize(data.client)) return;
    const details = localDetails(message);
    if (details.client && normalize(details.client) !== normalize(data.client)) return;
    const fields = {};
    const labels = {address: 'Address', title: 'Project', delivery: 'Delivery', validity: 'Validity',
      payment: 'Payment Terms', notes: 'Notes', deliverables: 'Deliverables', assumptions: 'Assumptions', exclusions: 'Exclusions'};
    for (const [field, label] of Object.entries(labels)) {
      if (data[field] && (data[field] !== before[field] || data.client !== before.client)) fields[label] = data[field];
    }
    if (extracted?.client && normalize(extracted.client) !== normalize(data.client)) return;
    if (extracted) Object.assign(fields, extracted.fields);
    const contacts = [...(extracted?.contacts || (/\b(?:contact|email|phone)\s*:/i.test(message) ? details.contacts : []))];
    const sales = data.knowledge?.sales;
    const oldSales = before.knowledge?.sales;
    if (sales) {
      if (sales.stage !== oldSales?.stage) fields['Lead Stage'] = sales.stage;
      if (sales.brief !== oldSales?.brief || data.client !== before.client) fields['Client Brief'] = sales.brief;
      const labels = {scope: 'Scope Details', city: 'City', requirements: 'Requirements', paymentProvider: 'Payment Provider', products: 'Products', country: 'Country', theme: 'Shopify Theme', catalog: 'Product Count', shipping: 'Shipping',
        pages: 'Pages', users: 'Users', timeline: 'Timeline', budget: 'Budget'};
      for (const [key, label] of Object.entries(labels)) {
        if (sales.answers[key] && (data.client !== before.client || sales.answers[key] !== oldSales?.answers?.[key])) fields[label] = sales.answers[key];
      }
      if (sales.answers.contactEmail && sales.answers.contactEmail !== oldSales?.answers?.contactEmail &&
          !contacts.some(contact => contact.email === sales.answers.contactEmail)) {
        contacts.push({email: sales.answers.contactEmail, name: sales.answers.contactName || '', phone: sales.answers.contactPhone || ''});
      } else if (sales.answers.contactName && !sales.answers.contactEmail && sales.answers.contactName !== oldSales?.answers?.contactName) {
        contacts.push({name: sales.answers.contactName});
      }
    }
    if (data.client === before.client && !Object.keys(fields).length && !contacts.length) return;
    let lead;
    try { lead = create(data.client, user); }
    catch (error) {
      if (error.status !== 409) throw error;
      activity(user, row.id, 'Lead access required', data.client, true);
      return;
    }
    update(lead.id, user, {fields, contacts}, message || 'Quotation ' + row.number + ' updated.', 'quotation');
  }
  async function exportXlsx(user) {
    const leads = list(user);
    return registerWorkbook(leads, id => events(id, user));
  }
  return {find, list, create, update, events, grant, members, syncQuote, exportXlsx, contentType};
}

export async function registerWorkbook(leads, historyFor) {
  const labels = new Set(leads.flatMap(lead => Object.keys(lead.data.fields)));
  const priority = ['Lead Stage', 'Project', 'Country', 'City', 'Timeline', 'Budget', 'Next Action'];
  const fields = [...priority.filter(label => labels.has(label)),
    ...[...labels].filter(label => !priority.includes(label)).sort()];
  const rows = leads.map(lead => {
    const contact = lead.data.contacts.find(person => person.id === lead.data.activeContact) || lead.data.contacts[0];
    return [lead.client, ...fields.map(label => lead.data.fields[label]), lead.owner_name,
      lead.updated, contact?.name, contact?.email, contact?.phone, lead.id];
  });
  const sheets = [
    registerSheet('Leads', ['Client', ...fields, 'Owner', 'Updated', 'Main Contact', 'Work Email', 'Mobile', 'Lead ID'], rows),
    registerSheet('Contacts', ['Client', 'Name', 'Role', 'Email', 'Phone', 'Lead ID', 'Contact ID'],
      leads.flatMap(lead => lead.data.contacts.map(person =>
        [lead.client, person.name, person.role, person.email, person.phone, lead.id, person.id]))),
    registerSheet('History', ['Client', 'Created', 'Actor', 'Source', 'Message', 'Event', 'Lead ID'],
      leads.flatMap(lead => historyFor(lead.id).map(event =>
        [lead.client, event.created, event.name, event.source, event.message, event.seq, lead.id]))),
  ];
  return writeExcelFile(sheets).toBuffer();
}
