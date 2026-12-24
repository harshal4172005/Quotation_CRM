import {quoteMaster} from './quote-master.js';
import {applyPatch} from './quote.js';

const unsure = /^(?:not sure|unknown|don.t know|skip|n\/a|no idea|later)[.! ]*$/i;
const questions = {
  client: 'What is the client or company name? If you only have a working name, you can use that.',
  country: 'Which country is the client in? I’ll use the local pricing.',
  theme: 'Does the client want to customize an existing Shopify theme, or design a new one from scratch? “Not sure” is fine.',
  catalog: 'Roughly how many products will the store launch with? An estimate is fine.',
  shipping: 'Does the client need shipping setup as well as online payments?',
  pages: 'About how many pages or main sections does the client need?',
  users: 'Who will use the system, and roughly how many people will use it?',
  timeline: 'When would the client like to launch? For example, within two months of kickoff.',
  budget: 'Has the client shared a budget range? You can say “not shared” or skip.',
  contact: 'What contact name and work email has the client shared? You can skip if you don’t have them.',
  terms: 'Would you like to use 50% advance, 50% before handover, with the quote valid for 15 days? Say “use suggested terms” or share the agreed terms.',
  tax: 'What tax percentage should appear on the quote? Enter the confirmed rate, or say “not sure” for administrator review.',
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

export async function guidedQuote(message, knowledge, current, env = process.env) {
  const saved = current.knowledge?.sales;
  const answer = clean(message);
  if (!knowledge || /\b(?:internal floor|margin|private pricing|floor price)\b/i.test(message) ||
      /^\s*(?:add|append)\s+\d+\s+[A-Z0-9]+-/i.test(message)) return null;
  const answers = {...saved?.answers};
  let prepared = current;
  const asked = saved?.asked;
  if (asked && answer && answer.length <= 500 && !/\b(?:new quotation|different client|another project|start over|how much|what is|what are)\b/i.test(message)) {
    if (asked === 'client') {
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
    } else if (asked === 'tax') {
      const rate = answer.match(/\b(\d+(?:\.\d{1,2})?)\s*%?\s*$/)?.[1];
      if (rate !== undefined && Number(rate) <= 100) prepared = applyPatch(prepared, {gst: Number(rate)});
      else if (skipped(answer)) answers.tax = 'Needs review';
    } else if (asked === 'timeline') {
      if (!skipped(answer)) prepared = applyPatch(prepared, {delivery: answer});
    } else if (asked === 'theme' && /\b(?:scratch|bespoke|new|fully custom)\b/i.test(answer)) {
      answers.theme = 'New theme from scratch';
    } else if (asked === 'theme' && /\b(?:existing|premium|prebuilt|customi[sz]e|template)\b/i.test(answer)) {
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
  const result = await quoteMaster(message, knowledge, prepared, env);
  if (!result) return null;
  const data = result.data;
  if (data.client) answers.client = data.client;
  if (data.knowledge?.country) answers.country = data.knowledge.country;
  factsFromBrief(message, answers);
  if (data.delivery) answers.timeline ||= data.delivery;
  const platform = data.knowledge?.master?.platform;
  const codes = data.knowledge?.master?.codes || [];
  const order = ['client', 'country', ...(platform === 'Shopify' ? ['theme','catalog','shipping'] :
    codes.some(code => code.startsWith('WEB')) ? ['pages'] : codes.some(code => /^(?:ERP|APP)-/.test(code)) ? ['users'] : []),
    'timeline', 'budget', 'contact', 'terms', 'tax'];
  const next = order.find(key => !answers[key] && !(key === 'client' && data.client) &&
    !(key === 'country' && data.knowledge?.country));
  const pending = next === 'terms' && data.payment && data.validity ? '' : next === 'tax' && data.gst != null ? '' : next;
  const remaining = pending || (next === 'terms' && data.gst == null && !answers.tax ? 'tax' : '');
  const needsReview = answers.tax === 'Needs review' || data.knowledge?.master?.themeMode === 'bespoke' ||
    data.knowledge?.master?.reviewRequired;
  const stage = data.client ? (remaining || !data.items.length ? 'Qualifying' : needsReview ? 'Quote needs review' : 'Quote ready') : 'New lead';
  const sales = {answers, asked: remaining, stage, brief: saved?.brief || message.slice(0, 500)};
  const responseData = {...data, knowledge: {...data.knowledge, sales}};
  const priceStart = result.text.indexOf('Published starting rates');
  const estimateEnd = result.text.indexOf('\nAdded the starting scope');
  const estimate = priceStart >= 0 && estimateEnd > priceStart
    ? result.text.slice(priceStart, estimateEnd).replace(/Published starting rates/, 'Estimated starting price')
      .replace(/^[A-Z]+-\d+ · /gm, '') : '';
  let text = !saved ? 'I’ll guide you through the client’s requirements and build a starting quote as we go.' : 'I’ve updated the requirements.';
  if (estimate && (!saved || JSON.stringify(data.items) !== JSON.stringify(current.items) ||
      /\b(?:price|estimate|how much|cost)\b/i.test(message))) text += '\n\n' + estimate;
  if (platform === 'Shopify' && !saved) text += '\n\nThis covers the standard store and requested integrations. A new custom design may need an additional estimate. Shopify subscriptions and third-party fees are separate.';
  if (remaining) text += '\n\n' + questions[remaining] + (optional.has(remaining) ? ' You can also say “skip”.' : '');
  else if (needsReview) text += '\n\nThis draft needs administrator review for the outstanding scope or tax before approval.';
  else if (data.items.length) text += '\n\nThe draft is ready for review. Confirm scope, tax and commercial terms before requesting approval.';
  else text += '\n\nThe scope needs an administrator’s pricing review before a final quote.';
  return {...result, data: responseData, text};
}
