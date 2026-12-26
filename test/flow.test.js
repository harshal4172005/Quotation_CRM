import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../src/server.js';
import {digest} from '../src/store.js';
import {applyPatch, blankQuote, totals} from '../src/quote.js';
import {readSheet} from 'read-excel-file/node';

test('money uses integer paise with line and GST rounding', () => {
  const data = applyPatch(blankQuote(), {gst: 18, items: [{description: 'Sensor', quantity: 5, rate: 18500}]});
  assert.deepEqual(totals(data), {lines: [9250000], subtotal: 9250000, tax: 1665000, total: 10915000});
  const small = applyPatch(blankQuote(), {gst: 18, items: [{description: 'Wire', quantity: .5, rate: .01}]});
  assert.deepEqual(totals(small), {lines: [1], subtotal: 1, tax: 0, total: 1});
});

test('employee quote, admin approval, scoped PDF grant and revocation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'quotation-test-'));
  const origin = 'http://127.0.0.1';
  const setupCode = 'test-only-setup-code';
  const password = 'test-only-long-password';
  await writeFile(join(directory, 'setup.json'), JSON.stringify({hash: digest(setupCode), expires: Date.now() + 60_000}));
  const mail = [];
  const {app, db} = createApp({DATA_DIR: directory, PUBLIC_ORIGIN: origin, AI_ORDER: 'local', OTP_SECRET: 'test-only-otp-secret'.repeat(3)}, {
    async send(message) { mail.push(message); },
  });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const root = origin + ':' + server.address().port;
  async function call(route, data, cookie, method = data === undefined ? 'GET' : 'POST') {
    const headers = {origin};
    if (cookie) headers.cookie = cookie;
    if (data !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(root + '/api' + route, {
      method, headers, body: data === undefined ? undefined : JSON.stringify(data),
    });
    const body = response.headers.get('content-type')?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return {status: response.status, body, cookie: response.headers.get('set-cookie')?.split(';')[0]};
  }

  async function requestCode(email, role) {
    const count = mail.length;
    assert.equal((await call('/login/' + role + '/request', {email})).status, 202);
    return mail.length > count ? mail.at(-1).text.match(/sign-in code is (\d{6})/)[1] : null;
  }

  function verifyCode(email, role, code) {
    return call('/login/' + role + '/verify', {email, code});
  }

  try {
    const admin = await call('/setup', {name: 'Admin', email: 'admin@example.test', password, token: setupCode});
    assert.equal(admin.status, 200);
    const invite = await call('/admin/invite', {name: 'Employee', email: 'sales@example.test'}, admin.cookie);
    assert.equal(invite.status, 201);
    assert.deepEqual(invite.body, {role: 'employee'});
    assert.equal(mail.at(-1).subject, 'Welcome to P3Q Operations');
    assert.match(mail.at(-1).text, /http:\/\/127\.0\.0\.1\/login/);
    assert.equal(await requestCode('sales@example.test', 'admin'), null);
    const employeeCode = await requestCode('sales@example.test', 'employee');
    assert.equal(await requestCode('sales@example.test', 'employee'), null);
    const wrongCode = employeeCode === '000000' ? '000001' : '000000';
    assert.equal((await verifyCode('sales@example.test', 'employee', wrongCode)).status, 401);
    const employee = await verifyCode('sales@example.test', 'employee', employeeCode);
    assert.equal(employee.status, 200);
    assert.equal((await verifyCode('sales@example.test', 'employee', employeeCode)).status, 401);
    assert.equal((await verifyCode('sales@example.test', 'admin', employeeCode)).status, 401);
    assert.equal((await call('/admin/users', undefined, employee.cookie)).status, 403);

    const draft = await call('/quotes', {}, employee.cookie);
    assert.equal(draft.status, 201);
    const id = draft.body.id;
    const quote = '/quotes/' + id;
    assert.equal((await call('/quotes', {source:id}, employee.cookie)).status,409);
    assert.equal((await call(quote + '/submit', {revision: draft.body.revision}, employee.cookie)).status, 400);
    const proposalDraft = await call('/quotes', {}, employee.cookie);
    const proposalUrl = '/quotes/' + proposalDraft.body.id;
    const revised = await call(proposalUrl + '/chat', {revision:0,
      message:'First look: Next week\nSupport: Six months\nClient questions: Who checks the text?; What languages do you need?\nPayment milestones: Start: 40%; Delivery: 60%'},employee.cookie);
    assert.equal(revised.status,200);
    assert.equal(revised.body.data.support,'Six months');
    assert.equal(revised.body.schedule.length,2);
    assert.equal(revised.body.data.clientQuestions.split('\n').length,2);
    const updated = await call(proposalUrl + '/chat', {revision:revised.body.revision,message:'Support: Nine months'}, employee.cookie);
    assert.equal(updated.body.data.firstLook,'Next week');
    assert.equal(updated.body.data.support,'Nine months');
    assert.equal((await call(proposalUrl + '/pdf?document=questions', undefined, employee.cookie)).status,409);
    const chat = await call(quote + '/chat', {
      revision: 0, message: 'Create a quotation for ABC Textiles. 5 industrial sensors at ₹18,500 each. GST 18%. Delivery in 2 weeks. Validity 30 days. Payment: 50% advance.',
    }, employee.cookie);
    assert.equal(chat.status, 200, JSON.stringify(chat.body));
    assert.deepEqual(chat.body.missing, []);
    assert.equal(chat.body.totals.total, 10915000);
    assert.equal((await call('/leads', undefined, employee.cookie)).status, 403);
    assert.equal((await call('/leads', {client:'Blocked'}, employee.cookie)).status, 403);
    const leadList = await call('/leads', undefined, admin.cookie);
    assert.equal(leadList.body.length, 1);
    assert.equal(leadList.body[0].client, 'ABC Textiles');
    const leadId = leadList.body[0].id;
    const leadChat = async (message, revision) => call('/leads/' + leadId + '/chat', {message, revision}, admin.cookie);
    const firstContact = await leadChat('Contact: Priya Shah; Role: Operations', leadList.body[0].revision);
    assert.equal(firstContact.status, 200, JSON.stringify(firstContact.body));
    const email = await leadChat('priya@example.test', firstContact.body.lead.revision);
    assert.equal(email.body.lead.data.contacts.length, 1);
    assert.equal(email.body.lead.data.contacts[0].email, 'priya@example.test');
    const secondContact = await leadChat('Contact: Ravi Patel; Email: ravi@example.test; Role: Finance; Budget: INR 200000', email.body.lead.revision);
    assert.equal(secondContact.body.lead.data.contacts.length, 2);
    assert.equal(secondContact.body.lead.data.fields.Budget, 'INR 200000');
    assert.equal((await leadChat('Client: Another Company; Budget: INR 1', secondContact.body.lead.revision)).status, 409);
    assert.equal((await leadChat('Budget: stale', 0)).status, 409);
    assert.equal((await call('/leads/export', undefined, employee.cookie)).status, 403);
    const leadExport = await call('/leads/export', undefined, admin.cookie);
    assert.equal(leadExport.status, 200, JSON.stringify(leadExport.body?.error));
    assert.equal((await readSheet(leadExport.body))[1][0], 'ABC Textiles');
    const detail = await call('/leads/' + leadId + '/detail', undefined, admin.cookie);
    assert.ok(detail.body.events.length >= 4);
    const sheet = '/leads/' + leadId;
    const revision = detail.body.lead.revision;
    const edited = await call(sheet, {revision,fields:{'Launch City':'Surat','Lead Stage':'Qualifying'}}, admin.cookie, 'PATCH');
    assert.equal(edited.status, 200);
    assert.equal(edited.body.data.fields['Launch City'], 'Surat');
    assert.equal(edited.body.data.contacts.length, 2);
    assert.equal((await call(sheet, {revision,fields:{Budget:'stale'}}, admin.cookie, 'PATCH')).status,409);
    assert.equal((await call(sheet, {revision:edited.body.revision,fields:{Company:'Other'}}, admin.cookie, 'PATCH')).status,400);
    const sheetExport = await call('/leads/export', undefined, admin.cookie);
    const rows = await readSheet(sheetExport.body);
    assert.equal(rows[1][rows[0].indexOf('Launch City')], 'Surat');
    assert.equal((await call(sheet + '/detail', undefined, employee.cookie)).status, 403);
    assert.equal((await call(sheet, {revision,fields:{Budget:'Blocked'}}, employee.cookie, 'PATCH')).status, 403);
    assert.equal((await call(sheet + '/chat', {revision,message:'Blocked'}, employee.cookie)).status, 403);
    const removeLead = (cookie, revision) => call('/leads/' + leadId, {revision}, cookie, 'DELETE');
    const latestRevision = edited.body.revision;
    assert.equal((await removeLead(employee.cookie, latestRevision)).status, 403);
    assert.equal((await removeLead(admin.cookie, latestRevision - 1)).status, 409);
    assert.equal((await removeLead(admin.cookie, latestRevision)).status, 200);
    assert.equal((await call('/leads/' + leadId + '/detail', undefined, admin.cookie)).status, 404);
    assert.equal((await call(quote, undefined, employee.cookie)).status, 200);
    assert.equal((await call(quote, {data: {client: 'Stale'}, revision: 0}, employee.cookie, 'PATCH')).status, 409);
    assert.equal((await call(quote + '/submit', {revision: chat.body.revision}, employee.cookie)).status, 200);
    assert.equal((await call('/admin/quotes/' + id + '/review', {status: 'Approved'}, employee.cookie)).status, 403);
    assert.equal((await call('/admin/quotes/' + id + '/review', {status: 'Approved'}, admin.cookie)).status, 200);
    assert.equal((await call(quote + '/pdf', undefined, employee.cookie)).status, 403);

    assert.equal((await call(quote + '/access', {kind: 'pdf', reason: 'Customer delivery'}, employee.cookie)).status, 201);
    const grants = (await call('/access', undefined, admin.cookie)).body;
    const grant = grants.find(row => row.quote_id === id);
    assert.equal((await call('/admin/access/' + grant.id, {decision: 'approve'}, admin.cookie)).status, 200);
    const pdf = await call(quote + '/pdf', undefined, employee.cookie);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await call('/admin/access/' + grant.id, {decision: 'revoke'}, admin.cookie)).status, 200);
    assert.equal((await call(quote + '/pdf', undefined, employee.cookie)).status, 403);
    assert.ok((await call('/activity', undefined, admin.cookie)).body.some(row => row.event === 'Quotation PDF download denied' && row.attention));

    const library = '/admin/rate-workbook';
    assert.equal((await call(library, undefined, employee.cookie)).status, 403);
    const rates = [
      {code: 'S-100', description: 'Industrial sensor', unit: 'piece', area: 'Surat', project: 'Automation', rate: '18,500'},
      {code: 'WEB-START', description: 'Five-page website with Razorpay checkout. Hosting billed separately.', unit: 'project', area: 'Surat', project: 'Website', rate: '25000'},
    ];
    const saved = await call(library, {rows: rates, revision: 0}, admin.cookie, 'PUT');
    assert.equal(saved.status, 200);
    assert.deepEqual((await call('/rates', undefined, employee.cookie)).body.rows, []);
    assert.equal((await call(library, {rows: [], revision: 0}, admin.cookie, 'PUT')).status, 409);
    const exported = await call(library + '/export', undefined, admin.cookie);
    assert.equal(exported.status, 200);
    assert.equal((await readSheet(exported.body))[1][5], 18500);

    const upload = await fetch(root + '/api' + library + '/sources?name=Company%20Rates.xlsx', {
      method: 'POST', headers: {origin, cookie: admin.cookie, 'Content-Type': 'application/octet-stream'}, body: exported.body,
    });
    assert.equal(upload.status, 201);
    const {sources} = await upload.json();
    const sourcePath = library + '/sources/' + sources[0].id;
    assert.deepEqual((await call(sourcePath, undefined, admin.cookie)).body, exported.body);
    assert.equal((await call(sourcePath, undefined, employee.cookie)).status, 403);
    const importPath = sourcePath + '/sheet?' + new URLSearchParams({name: sources[0].sheets[0].name, mode: 'import'});
    assert.deepEqual((await call(importPath, undefined, admin.cookie)).body.rows, [{...rates[0], rate: 18500}, {...rates[1], rate: 25000}]);

    const webQuote = '/quotes/' + (await call('/quotes', {}, employee.cookie)).body.id;
    const unpublishedAnswer = await call(webQuote + '/chat', {revision: 0, message: 'What is included in WEB-START?'}, employee.cookie);
    assert.match(unpublishedAnswer.body.messages.at(-1).text, /no published rates/);

    const publication = await call(library + '/publish', {revision: saved.body.revision, enabled: true}, admin.cookie);
    assert.equal(publication.status, 200);
    const published = (await call('/rates?q=Surat', undefined, employee.cookie)).body;
    assert.equal(published.rows[0].rate, 18500);
    const answer = await call(webQuote + '/chat', {revision: unpublishedAnswer.body.revision, message: 'What is included in the website package in Surat?'}, employee.cookie);
    assert.equal(answer.body.messages.at(-1).source, 'workbook');
    assert.match(answer.body.messages.at(-1).text, /WEB-START.*Razorpay checkout.*Hosting billed separately/);
    assert.match(answer.body.messages.at(-1).text, /₹25,000.00 per project · Surat/);
    assert.deepEqual(answer.body.data.items, []);
    const webAdd = await call(webQuote + '/chat', {revision: answer.body.revision, message: 'Add 2 WEB-START from workbook'}, employee.cookie);
    assert.equal(webAdd.body.totals.subtotal, 5000000);
    const second = (await call('/quotes', {}, employee.cookie)).body;
    const selection = {code: 'S-100', version: published.version, quantity: 5, revision: second.revision};
    const added = await call('/quotes/' + second.id + '/rate', selection, employee.cookie);
    assert.equal(added.status, 200);
    assert.equal(added.body.totals.subtotal, 9250000);
    assert.equal((await call(library + '/publish', {revision: publication.body.revision, enabled: false}, admin.cookie)).status, 200);
    assert.equal((await call('/quotes/' + second.id + '/rate', selection, employee.cookie)).status, 409);
    assert.equal((await call('/quotes/' + second.id, undefined, employee.cookie)).body.data.items[0].rate, 18500);

    const adminInvite = await call('/admin/invite', {name: 'Second Admin', email: 'second@example.test', role: 'admin'}, admin.cookie);
    assert.equal(adminInvite.status, 201);
    assert.match(mail.at(-1).text, /http:\/\/127\.0\.0\.1\/admin/);
    assert.equal(await requestCode('second@example.test', 'employee'), null);
    const statusPath = '/admin/users/' + admin.body.id + '/status';
    assert.equal((await call(statusPath, {active:false}, admin.cookie)).status, 409);
    const secondAdmin = await verifyCode('second@example.test', 'admin', await requestCode('second@example.test', 'admin'));
    assert.equal(secondAdmin.status, 200);
    assert.equal(secondAdmin.body.role, 'admin');
    assert.equal((await call('/admin/users/' + secondAdmin.body.id, undefined, secondAdmin.cookie, 'DELETE')).status, 409);
    assert.equal((await call('/admin/users/' + employee.body.id, undefined, secondAdmin.cookie, 'DELETE')).status, 204);
    assert.equal((await call('/me', undefined, employee.cookie)).status, 401);
    assert.equal((await call('/admin/users/' + employee.body.id + '/status', {active: true}, admin.cookie)).status, 404);
    assert.equal((await call(quote, undefined, secondAdmin.cookie)).status, 200);
    assert.equal((await call(statusPath, {active:false}, secondAdmin.cookie)).status, 200);
    assert.equal((await call('/me', undefined, admin.cookie)).status, 401);
    assert.equal((await call(statusPath, {active:true}, secondAdmin.cookie)).status, 200);
    assert.equal((await call('/me', undefined, admin.cookie)).status, 401);
    assert.equal((await call('/admin/users/' + admin.body.id, undefined, secondAdmin.cookie, 'DELETE')).status, 204);
    assert.equal((await call('/me', undefined, admin.cookie)).status, 401);
    assert.deepEqual((await call('/admin/users', undefined, secondAdmin.cookie)).body.map(user => user.id), [secondAdmin.body.id]);
    const replacement = await call('/admin/invite', {name: 'Replacement', email: 'sales@example.test'}, secondAdmin.cookie);
    assert.equal(replacement.status, 201);
    const newEmployee = await verifyCode('sales@example.test', 'employee', await requestCode('sales@example.test', 'employee'));
    assert.equal((await call(quote, undefined, newEmployee.cookie)).status, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
    await rm(directory, {recursive: true, force: true});
  }
});
