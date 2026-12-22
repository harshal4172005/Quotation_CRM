import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../src/server.js';
import {digest} from '../src/store.js';
import {applyPatch, blankQuote, totals} from '../src/quote.js';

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
  const {app, db} = createApp({DATA_DIR: directory, PUBLIC_ORIGIN: origin, AI_ORDER: 'local'});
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

  try {
    const admin = await call('/setup', {name: 'Admin', email: 'admin@example.test', password, token: setupCode});
    assert.equal(admin.status, 200);
    const invite = await call('/admin/invite', {name: 'Employee', email: 'sales@example.test'}, admin.cookie);
    assert.equal(invite.status, 201);
    const employee = await call('/activate', {token: invite.body.invite, password});
    assert.equal(employee.status, 200);
    assert.equal((await call('/login/admin', {email: 'sales@example.test', password})).status, 401);
    assert.equal((await call('/admin/users', undefined, employee.cookie)).status, 403);

    const draft = await call('/quotes', {}, employee.cookie);
    assert.equal(draft.status, 201);
    const id = draft.body.id;
    const quote = '/quotes/' + id;
    assert.equal((await call(quote + '/submit', {revision: draft.body.revision}, employee.cookie)).status, 400);
    const chat = await call(quote + '/chat', {
      revision: 0, message: 'Create a quotation for ABC Textiles. 5 industrial sensors at ₹18,500 each. GST 18%. Delivery in 2 weeks. Validity 30 days. Payment: 50% advance.',
    }, employee.cookie);
    assert.equal(chat.status, 200);
    assert.deepEqual(chat.body.missing, []);
    assert.equal(chat.body.totals.total, 10915000);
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
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
    await rm(directory, {recursive: true, force: true});
  }
});

