import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.js';
import {knowledgeStore} from '../src/knowledge-base.js';

test('regional edits publish a new version and reject stale or incomplete matrices', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'p3q-pricing-test-'));
  const store = openStore(directory);
  try {
    const actor = {id: 'admin', role: 'admin'};
    store.run('INSERT INTO users (id,name,email,role) VALUES (?,?,?,?)', actor.id, 'Admin', 'admin@example.test', actor.role);
    const data = {services: [{code: 'WEB-03', name: 'E-commerce'}], regions: [], questions: [], addOns: [], prices: [
      {code: 'WEB-03', region: 'INDIA', currency: 'INR', price: 160000, ref: 'Matrix row 7'},
      {code: 'WEB-03', region: 'US', currency: 'USD', price: 4000, ref: 'Matrix row 8'},
    ]};
    store.run('INSERT INTO quotation_knowledge (name,data) VALUES (?,?)', 'test.xlsx', JSON.stringify(data));
    const knowledge = knowledgeStore(store);
    const initial = knowledge.current();
    const edits = [{code: 'WEB-03', region: 'INDIA', price: '165000'}, {code: 'WEB-03', region: 'US', price: 4000}];
    const updated = knowledge.updatePrices(edits, initial.version, actor);
    assert.equal(updated.prices[0].price, 165000);
    assert.equal(updated.prices[1].price, 4000);
    assert.match(updated.prices[0].ref, /admin override/);
    assert.equal(updated.version, initial.version + 1);
    assert.throws(() => knowledge.updatePrices(edits, initial.version, actor), /Pricing changed/);
    assert.throws(() => knowledge.updatePrices(edits.slice(0, 1), updated.version, actor), /complete price matrix/);
    assert.equal(knowledge.current().version, updated.version);
  } finally {
    store.db.close();
    await rm(directory, {recursive: true, force: true});
  }
});
