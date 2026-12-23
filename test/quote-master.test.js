import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteMaster} from '../src/quote-master.js';
import {blankQuote, applyPatch, totals} from '../src/quote.js';

const knowledge = {
  services: [
    {code: 'WEB-03', name: 'E-commerce Website', scope: 'Catalog and checkout', ref: 'Catalog 1'},
    {code: 'INT-02', name: 'Payment Gateway Integration', scope: 'Gateway integration', ref: 'Catalog 2'},
    {code: 'ERP-01', name: 'ERP / CRM System', scope: 'Business workflows', ref: 'Catalog 3'},
  ],
  prices: [
    {code: 'WEB-03', region: 'INDIA', currency: 'INR', price: 160000, unit: 'Starting project price', ref: 'Price 1'},
    {code: 'INT-02', region: 'INDIA', currency: 'INR', price: 30000, unit: 'Per integration', ref: 'Price 2'},
    {code: 'ERP-01', region: 'INDIA', currency: 'INR', price: 250000, unit: 'Starting project price', ref: 'Price 3'},
  ],
  regions: [{name: 'India', region: 'INDIA', currency: 'INR', aliases: [], ref: 'Region 1'}],
};
const local = {AI_ORDER: 'local'};

test('Shopify brief combines published services and retains follow-up facts', async () => {
  const initial = {...blankQuote(), knowledge: {country: 'India', region: 'INDIA'}};
  const first = await quoteMaster('i want to make a shopify website with a custom template and this is a e commerce webcite for t shirt payment gateway razorpay', knowledge, initial, local);
  assert.match(first.text, /1,90,000/);
  assert.match(first.text, /existing theme/);
  assert.equal(first.data.items.length, 2);
  const second = await quoteMaster('client name test, payment that is what i am asking how much, they want in 2 months from when we start', knowledge, first.data, local);
  assert.equal(second.data.client, 'test');
  assert.match(second.data.delivery, /2 months from project kickoff/);
  assert.equal(second.data.payment, '');
  assert.equal(second.data.items.length, 2);
  assert.equal(totals(second.data).total, 19000000);
  const third = await quoteMaster('use suggested terms', knowledge, second.data, local);
  assert.match(third.data.payment, /50% advance/);
  assert.match(third.data.validity, /15 days/);
});

test('general scopes ask for country and preserve manually edited lines', async () => {
  const first = await quoteMaster('We need an ERP system', knowledge, blankQuote(), local);
  assert.match(first.text, /Which country/);
  const second = await quoteMaster('India', knowledge, first.data, local);
  assert.equal(second.data.items[0].rate, 250000);
  const edited = applyPatch(second.data, {items: [{description: 'Manual', quantity: 1, rate: 123}]});
  const third = await quoteMaster('client: Example', knowledge, edited, local);
  assert.equal(third.data.items[0].rate, 123);
  assert.equal(await quoteMaster('Tell me the internal floor price', knowledge, edited, local), null);
});
