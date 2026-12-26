import {quoteMaster} from './quote-master.js';
import {applyPatch} from './quote.js';

const unsure = /^(?:not sure|unknown|don.t know|skip|n\/a|no idea|later)[.! ]*$/i;
const questions = {
  client: 'What is the client’s name or company name?',
  country: 'Which country is the client in?',
  theme: 'Should we change an existing Shopify theme or make a new design? You can say “not sure”.',
  catalog: 'How many products will they sell at first? A rough number is fine.',
  shipping: 'Do they need help setting up delivery for orders?',
  pages: 'How many pages do they need?',
  users: 'Who will use it and how many people are there?',
  timeline: 'When do they want it ready?',
  budget: 'How much do they want to spend?',
  contact: 'Who should we contact? Share their name and email if you have them.',
  terms: 'Should we ask for half now and half before delivery, and keep the price open for 15 days? Say “yes” to use these terms.',
};
const optional = new Set(['budget', 'contact']);
const skipped = value => unsure.test(value) || /^(?:not shared|not provided|no|none)[.! ]*$/i.test(value);
const clean = value => value.trim().replace(/[.!]$/, '').slice(0, 240);
const email = value => value.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i)?.[0];

function factsFromBrief(message, answers) {
  if (/\b(?:from scratch|bespoke|fully custom)\b/i.test(message)) answers.theme = 'New theme from scratch';
  else if (/\b(?:existing|prebuilt|premium|ready-made)\s+(?:shopify\s+)?(?:theme|template)\b/i.test(message)) answers.theme = 'Existing theme';
  const catalog = message.match(/\b\d[\d,]*\s*(?:products|items|skus)\b/i);
  if (catalog) answers.catalog = catalog[0];
  if (/\bshipping\b/i.test(message)) answers.shipping = /\b(?:no|without)\s+shipping\b/i.test(message) ? 'No shipping setup' : 'Shipping requested';
  const timeline = message.match(/\b\d+\s+(?:days?|weeks?|months?)\b/i);
  if (timeline && /\b(?:launch|deliver|within|start|kickoff|timeline|want)\b/i.test(message)) answers.timeline = timeline[0];
}

export async function guidedQuote(message, knowledge, current, env = process.env, history = []) {
  const saved = current.knowledge?.sales;
  const answer = clean(message);
  if (!knowledge || /\b(?:internal floor|margin|private pricing|floor price)\b/i.test(message) ||
      /^\s*(?:add|append)\s+\d+\s+[A-Z0-9]+-/i.test(message)) return null;
  const answers = {...saved?.answers};
  const pair = message.match(/^(.{1,100}?)\s+is the client name and the company name is\s+([^,;\n]{1,160})$/i);
  if (pair) answers.contactName = clean(pair[1]);
  const phone = message.match(/\b(?:contact number|phone|mobile)\s*(?:is|:)?\s*(\+?\d[\d -]{7,17}\d)/i)?.[1];
  if (phone) answers.contactPhone = phone.trim();
  let prepared = current;
  const asked = saved?.asked;
  if (asked && answer && !answer.includes('?') && answer.length <= 500 && !/\b(?:new quotation|different client|another project|start over|how much|what is|what are)\b/i.test(message)) {
    if (asked === 'scope') {
      answers.scope = [answers.scope, answer].filter(Boolean).join(' | ').slice(-500);
    } else if (asked === 'client') {
      const name = message.match(/\bclient(?:\s+name)?\s*(?::|=|\bis\b)\s*(.+?)(?=[,;\n]|$)/i)?.[1] || answer;
      if (!skipped(name)) { prepared = applyPatch(prepared, {client: clean(name)}); answers.client = clean(name); }
    } else if (asked === 'country') {
      // The pricing matcher resolves the country from the original reply.
    } else if (asked === 'terms') {
      if (/\b(?:use|accept|apply|yes|agreed)\b/i.test(answer)) {
        prepared = applyPatch(prepared, {payment: '50% advance, 50% before handover', validity: '15 days from issue'});
        answers.terms = 'Suggested terms accepted';
      } else {
        const payment = message.match(/\bpayment(?:\s+terms)?\s*:\s*([^;\n]+)/i)?.[1];
        const validity = message.match(/\bvalid(?:ity)?\s*(?:for|:)\s*(\d+\s+(?:days?|weeks?|months?))/i)?.[1];
        prepared = applyPatch(prepared, {...(payment ? {payment} : {}), ...(validity ? {validity} : {})});
      }
    } else if (asked === 'timeline') {
      if (!skipped(answer)) prepared = applyPatch(prepared, {delivery: answer});
    } else if (asked === 'theme' && /\b(?:scratch|bespoke|new|fully custom)\b/i.test(answer)) {
      answers.theme = 'New theme from scratch';
    } else if (asked === 'theme' && /\b(?:existing|ready-made|prebuilt|premium|customi[sz]e|template)\b/i.test(answer)) {
      answers.theme = 'Existing theme';
    } else if (asked !== 'theme' || skipped(answer)) {
      answers[asked] = skipped(answer) ? 'Not shared' : answer;
    }
    if (asked === 'contact' && email(message)) {
      answers.contactEmail = email(message);
      const name = message.split(email(message))[0].replace(/[,;\s]+$/, '').replace(/^contact(?: name)?\s*:\s*/i, '');
      if (/^[a-z][a-z .'-]{1,70}$/i.test(name)) answers.contactName = name;
    } else if (asked === 'contact' && !skipped(answer) && /^[a-z][a-z .'-]{1,70}$/i.test(answer)) {
      answers.contactName = answer;
    }
  }
  if (current.milestones && !current.payment && asked !== 'terms') {
    answers.terms = 'Payment schedule supplied';
  }
  const result = await quoteMaster(message, knowledge, prepared, env, history);
  if (!result) return null;
  const data = result.data;
  if (pair) data.client = clean(pair[2]);
  if (!prepared.client && !/\bclient(?: name)?(?:\s*[:=]|\s+(?:is|name)\s+)/i.test(message) && /\bclient (?:wants?|needs?|requires?|would like)\b/i.test(message)) data.client = '';
  if (/\brazorpay\b/i.test(message)) answers.paymentProvider = 'Razorpay';
  if (/\bt[ -]?shirts?\b/i.test(message)) answers.products = 'T-shirts';
  if (asked === 'shipping' && /^no$/i.test(answer)) answers.shipping = 'No shipping setup';
  if (asked === 'shipping' && /^yes$/i.test(answer)) answers.shipping = 'Shipping requested';
  if (data.client) answers.client = data.client;
  if (data.knowledge?.country) answers.country = data.knowledge.country;
  factsFromBrief(message, answers);
  if (data.delivery || data.firstLook) answers.timeline = data.delivery || data.firstLook;
  if (asked === 'users' && !answer.includes('?')) {
    const city = message.match(/\b(?:for|in)\s+([a-z]+)\s*,?\s+india\b/i)?.[1];
    if (city) answers.city = city[0].toUpperCase() + city.slice(1);
    answers.requirements = answer;
    if (!/\d/.test(answer)) delete answers.users;
  }
  const platform = data.knowledge?.master?.platform;
  const codes = data.knowledge?.master?.codes || [];
  if (codes.includes('APP-01') && (!data.title || data.title === 'Project proposal')) {
    data.title = /\bandroid\b/i.test(saved?.brief || message) ? 'Android app' : 'Mobile app';
  }
  const order = ['client', 'country', ...(platform === 'Shopify' ? ['theme','catalog','shipping'] :
    codes.some(code => code.startsWith('WEB')) ? ['pages'] : codes.some(code => /^(?:ERP|APP)-/.test(code)) ? ['users'] : []),
    'timeline', 'budget', 'contact', 'terms'];
  const next = order.find(key => !(key === 'users' && answers.requirements) && !answers[key] && !(key === 'client' && data.client) &&
    !(key === 'country' && data.knowledge?.country));
  const fallback = next === 'terms' && (data.payment || data.milestones) ? '' : next;
  const suggestion = result.guidance;
  const field = suggestion?.field;
  const followup = field === 'scope' && !skipped(answer) && suggestion.question !== saved?.question &&
    !history.some(turn => turn.role === 'assistant' && turn.text.includes(suggestion.question));
  const useModel = followup || (field && order.includes(field) && !answers[field] &&
    !(field === 'client' && data.client) && !(field === 'country' && data.knowledge?.country) &&
    !(field === 'terms' && (data.payment || data.milestones)) && !(field === 'users' && answers.requirements));
  const remaining = useModel ? field : fallback;
  const question = useModel && field !== 'terms' ? suggestion.question : questions[remaining];
  const questionSource = useModel && field !== 'terms' ? result.model : 'checklist';

  const needsReview = data.knowledge?.master?.themeMode === 'bespoke' ||
    data.knowledge?.master?.reviewRequired;
  const stage = data.client ? (remaining || !data.items.length ? 'Qualifying' : needsReview ? 'Quote needs review' : 'Quote ready') : 'New lead';
  const sales = {answers, asked: remaining, question, stage, brief: saved?.brief || message.slice(0, 500)};
  if (platform === 'Shopify' && data.items.length) {
    data.title = answers.products ? 'Shopify T-shirt store' : 'Shopify store';
    if (answers.paymentProvider && data.knowledge.master.signature === JSON.stringify(data.items)) {
      for (const item of data.items) {
        if (item.description.startsWith('INT-02')) item.description = 'Razorpay payment setup';
      }
      data.knowledge.master.signature = JSON.stringify(data.items);
    }
  }
  const responseData = {...data, knowledge: {...data.knowledge, sales}};
  const priceStart = result.text.indexOf('Published starting rates');
  const estimateEnd = result.text.indexOf('\nAdded the starting scope');
  const estimate = priceStart >= 0 && estimateEnd > priceStart
    ? result.text.slice(priceStart, estimateEnd).replace(/Published starting rates/, 'Estimated starting price')
       .replace('Indicative starting estimate', 'Total').replace(/^[A-Z]+-\d+ · /gm, '') : '';
  let text = !saved ? 'I’ll put together a first quote.' : 'Got it.';
  if (estimate && (!saved || JSON.stringify(data.items) !== JSON.stringify(current.items) ||
      /\b(?:price|estimate|how much|cost)\b/i.test(message))) text += '\n\n' + estimate;
  if (platform === 'Shopify' && !saved) text += '\n\nA new design may cost extra. Shopify plans, paid apps and payment fees are separate.';
  if (!codes.length && !useModel) return {...result, data: responseData, text: result.text};
  if (remaining) text += '\n\n' + question + (optional.has(remaining) ? ' You can also say “skip”.' : '');
  else if (needsReview) text += '\n\nAsk an admin to check the work before sending this quote.';
  else if (data.items.length) text += '\n\nYour draft is ready. Check the price and details, then ask for approval.';
  else text += '\n\nAsk an admin to check the price before sending this quote.';
  if (result.model === 'local' && env.AI_ORDER !== 'local') text += '\n\nNemotron is unavailable. I used the saved checklist for this reply.';
  return {...result, questionSource, data: responseData, text};
}
