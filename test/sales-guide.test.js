import test from 'node:test';
import assert from 'node:assert/strict';
import {guidedQuote} from '../src/sales-guide.js';
import {blankQuote} from '../src/quote.js';
import {openStore} from '../src/store.js';
import {leadRegister} from '../src/leads.js';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const knowledge = {
  services: [
    {code: 'WEB-03', name: 'E-commerce Website', scope: 'Storefront', ref: 'Catalog 1'},
    {code: 'INT-02', name: 'Payment Gateway Integration', scope: 'Gateway', ref: 'Catalog 2'},
  ],
  prices: [
    {code: 'WEB-03', region: 'INDIA', currency: 'INR', price: 160000, unit: 'Starting project price'},
    {code: 'INT-02', region: 'INDIA', currency: 'INR', price: 30000, unit: 'Per integration'},
  ],
  regions: [{name: 'India', region: 'INDIA', currency: 'INR', aliases: [], ref: 'India'}],
};
const env = {AI_ORDER: 'local'};

test('guides a nontechnical salesperson and records a qualified scope', async () => {
  let result = await guidedQuote('A client needs a Shopify store for T-shirts with Razorpay', knowledge, blankQuote(), env);
  assert.equal(result.data.client, '');
  assert.match(result.text, /client or company name/);
  result = await guidedQuote('Acme Apparel', knowledge, result.data, env);
  assert.equal(result.data.client, 'Acme Apparel');
  assert.match(result.text, /Which country/);
  result = await guidedQuote('India', knowledge, result.data, env);
  assert.match(result.text, /1,90,000/);
  assert.match(result.text, /existing Shopify theme/);
  result = await guidedQuote('Existing theme', knowledge, result.data, env);
  assert.match(result.text, /how many products/);
  result = await guidedQuote('50 products', knowledge, result.data, env);
  assert.match(result.text, /shipping/);
  result = await guidedQuote('Yes', knowledge, result.data, env);
  assert.match(result.text, /launch/);
  result = await guidedQuote('2 months', knowledge, result.data, env);
  assert.equal(result.data.delivery, '2 months');
  result = await guidedQuote('Not shared', knowledge, result.data, env);
  result = await guidedQuote('Priya Shah, priya@example.com', knowledge, result.data, env);
  assert.match(result.text, /50% advance/);
  result = await guidedQuote('use suggested terms', knowledge, result.data, env);
  assert.match(result.text, /tax percentage/);
  result = await guidedQuote('18%', knowledge, result.data, env);
  assert.equal(result.data.knowledge.sales.stage, 'Quote ready');
  assert.equal(result.data.gst, 18);
  assert.equal(result.data.knowledge.sales.answers.contactEmail, 'priya@example.com');
  assert.equal(result.data.items.length, 2);
});

test('quotation conversations update the matching client lead and contact', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'p3q-sales-'));
  const store = openStore(directory);
  try {
    const user = {id: 'sales', name: 'Sales', role: 'employee'};
    store.run('INSERT INTO users (id,name,email,role) VALUES (?,?,?,?)', user.id, user.name, 'sales@example.com', user.role);
    const leads = leadRegister(store);
    let before = blankQuote();
    for (const message of ['A client needs a Shopify store with Razorpay', 'Acme Apparel', 'India',
      'Existing theme', '50 products', 'Yes', '2 months', 'Not shared', 'Priya Shah, priya@example.com']) {
      const result = await guidedQuote(message, knowledge, before, env);
      leads.syncQuote({id: 'quote', number: 'Q-1', data: JSON.stringify(before)}, result.data, user, message);
      before = result.data;
    }
    const [lead] = leads.list(user);
    assert.equal(lead.client, 'Acme Apparel');
    assert.equal(lead.data.fields['Lead Stage'], 'Qualifying');
    assert.equal(lead.data.fields['Product Count'], '50 products');
    assert.equal(lead.data.contacts[0].email, 'priya@example.com');
    assert.equal(lead.data.contacts[0].name, 'Priya Shah');
    assert.ok((await leads.exportXlsx(user)).length > 0);
  } finally {
    store.db.close();
    rmSync(directory, {recursive: true, force: true});
  }
});
