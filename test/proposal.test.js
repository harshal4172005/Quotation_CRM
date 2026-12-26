import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPatch,blankQuote,paymentPlan,missing,totals} from '../src/quote.js';
import {makePdf} from '../src/proposal-pdf.js';
import {once} from 'node:events';

test('staged payments track one-time prices and leave monthly charges separate', () => {
  const data = applyPatch(blankQuote(),{client:'Sample', firstLook:'Next week',
    milestones:'Start: 20%\nReview: 30%\nDelivery: 50%',
    items:[{description:'Design',quantity:1,rate:100.01},{description:'Support',rate:500,quantity:1,billing:'monthly'}]});
  assert.deepEqual(missing(data),[]);
  assert.deepEqual(paymentPlan(data).map(row=>row.value), [2000,3001,5000]);
  const changed=applyPatch(data,{items:[{description:'Updated design',rate:800,quantity:1}]});
  assert.equal(paymentPlan(changed).reduce((n,row)=>n+row.value,0),totals(changed).total);
  assert.throws(()=>applyPatch(data,{milestones:'Start: 90%'}),/100%/);
  assert.deepEqual(paymentPlan(applyPatch(data,{milestones:''})),[]);
});

test('question sheet is separate from the signed proposal',async () => {
  const data = applyPatch(blankQuote(),{client:'Sample',clientQuestions:'Who will approve the design?\nWhat files can you share?',
    items:[{description:'Design',quantity:1,rate:100}], firstLook:'Next week',payment:'On delivery'});
  for(const questions of [false,true]) {
    const doc = makePdf({number:'TEST-01',data,created:'2026-12-01 00:00:00'}, {},questions);
    const end=once(doc,'end');
    doc.resume();
    doc.end();
    await end;
    assert.equal(doc.page.document._pageBufferStart,1);
  }
});
