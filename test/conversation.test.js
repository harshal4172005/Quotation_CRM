import test from 'node:test';
import assert from 'node:assert/strict';
import {salesConversation, projectAmount, isConversation} from '../src/conversation.js';
import {blankQuote, totals, missing, paymentPlan} from '../src/quote.js';

test('recognizes fixed fees and routes follow-up corrections into conversation', () => {
  assert.equal(projectAmount('Make overall quotation of 13k INR'), 1300000);
  assert.equal(projectAmount('What is the budget for 13k?'), undefined);
  assert.equal(isConversation('Remove room booking', {knowledge:{dialogue:{}}}), true);
});

test('keeps a fixed fee, records milestones and respects an omitted timeline', async () => {
  const original=globalThis.fetch;
  globalThis.fetch=async (_url, options) => {
    const request=JSON.parse(options.body);
    const prompt=request.messages[0].content;
    const input=JSON.parse(request.messages[1].content);
    const result=prompt.includes('Prepare a draft project proposal')
      ? {title:'Website Revamp',objective:'Refresh the website.',deliverables:'Website and chatbot.'}
      : {field:'scope',question:'What should the chatbot answer?',client:'',changes:{},codes:[],paymentSteps:['Advance','Design','Development','Handover']};
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(result)}}]})};
  };
  const env={NVIDIA_MODEL:'nemotron',NVIDIA_API_KEY:'test'};
  try {
    let quote=blankQuote(), history=[];
    for (const message of [
      'Client company name is Temple Trust. Make quotation 66000 INR. Do not include timeline or validity.',
      '25% advance, 25% design, 30% development, 20% handover.',
      'Make overall quotation of 13k INR. Remove room booking.',
      'Please finish the quotation.'
    ]) {
      const reply=await salesConversation(message,null,quote,history,env);
      quote=reply.data;
      history.push({role:'user',text:message},{role:'assistant',text:reply.text});
    }
    assert.equal(quote.client,'Temple Trust');
    assert.equal(totals(quote).total,1300000);
    assert.equal(paymentPlan(quote).reduce((sum,row)=>sum+row.value,0),1300000);
    assert.deepEqual(missing(quote),[]);
    assert.equal(quote.objective,'Refresh the website.');
  } finally { globalThis.fetch=original; }
});
