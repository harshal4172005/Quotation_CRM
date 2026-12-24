import {interpretQuote} from './assistant.js';
import {regionMatches} from './knowledge-chat.js';
import {applyPatch} from './quote.js';

const normalize = text => text.toLowerCase().replace(/websicte|webcite|webiste/g, 'website')
  .replace(/e[\s-]?commerce|e[\s-]?comerce/g, 'ecommerce');
const rules = [
  ['WEB-03', /\b(?:shopify|ecommerce|online store|online shop)\b/],
  ['ERP-01', /\b(?:erp|crm)\b/],
  ['APP-01', /\b(?:mobile app|android app|ios app)\b/],
  ['WEB-04', /\b(?:custom web app|web application|web portal)\b/],
  ['AI-02', /\b(?:rag|document chatbot|knowledge bot)\b/],
  ['AI-01', /\b(?:chatbot|chat bot|ai assistant)\b/],
  ['AUT-03', /\b(?:whatsapp automation|whatsapp bot)\b/],
  ['AUT-02', /\bn8n\b/],
  ['AUT-01', /\b(?:process automation|workflow automation|automate workflows)\b/],
  ['INT-02', /\b(?:razorpay|stripe|payment gateway|payment integration)\b/],
  ['SEO-01', /\b(?:seo setup|technical seo|seo package)\b/],
  ['MNT-01', /\b(?:ongoing maintenance|monthly support|maintenance plan)\b/],
  ['WEB-01', /\b(?:corporate website|business website|company website|portfolio website)\b/],
  ['WEB-02', /\b(?:landing page|campaign page)\b/],
];
const privateQuery = /\b(?:internal floor|floor price|negotiation target|negotiated target|minimum price|manual review below|max(?:imum)? auto discount|margin|private pricing)\b/i;
const direct = /^\s*(?:add|append)\s+\d+(?:\.\d+)?\s+[A-Z0-9]+(?:-[A-Z0-9]+)+\b/i;
const projectIntent = /\b(?:wants?|needs?|build|create|develop|make|project|requires?|quote|quotation|estimate)\b/i;
const manual = /\b(?:enterprise|rush|urgent|high[- ]scale|discount|negotiat\w*)\b/i;
const format = (currency, value) => new Intl.NumberFormat('en-IN', {style: 'currency', currency, maximumFractionDigits: 2}).format(value);

function localCodes(message) {
  const found = rules.filter(([, pattern]) => pattern.test(message)).map(([code]) => code);
  if (found.includes('WEB-03') || found.includes('WEB-04') || found.includes('WEB-02')) {
    const index = found.indexOf('WEB-01');
    if (index >= 0) found.splice(index, 1);
  }
  if (found.includes('AI-02')) {
    const index = found.indexOf('AI-01');
    if (index >= 0) found.splice(index, 1);
  }
  if (found.includes('AUT-02') || found.includes('AUT-03')) {
    const index = found.indexOf('AUT-01');
    if (index >= 0) found.splice(index, 1);
  }
  return found;
}

function clientFrom(message) {
  return message.match(/\bclient(?:\s+name)?(?:\s*[:=]\s*|\s+(?:is|name)\s+)([\w][\w &'-]{0,90}?)(?=\s*[,.;\n]|\s+(?:payment|delivery|they|validity|gst|and)\b|$)/i)?.[1]?.trim();
}

function deliveryFrom(message) {
  const match = message.match(/\b(?:in|within|delivery(?:\s+in|\s+within|\s*:)?)\s+(\d+\s+(?:days?|weeks?|months?))\b/i);
  if (match && /\b(?:approx(?:imately)?|roughly|about|around|flexible|not exactly)\b/i.test(message)) {
    return 'About ' + match[1] + ' (flexible)';
  }
  return match ? 'Within ' + match[1] + (/\b(?:start|kickoff|kick off)\b/i.test(message) ? ' from project kickoff' : '') : '';
}

export async function quoteMaster(message, knowledge, current, env = process.env, history = []) {
  if (!knowledge || privateQuery.test(message) || direct.test(message) || /\bfrom\s+(?:the\s+)?(?:rate\s+)?workbook\b/i.test(message)) return null;
  const text = normalize(message);
  const previous = current.knowledge?.master;
  const detected = localCodes(text);
  const codeLookup = /\b[A-Z]{2,6}-\d{2}\b/i.test(message);
  if (codeLookup && !previous) return null;
  const isBrief = projectIntent.test(text) &&
    (/\b(?:shopify|ecommerce|online store|online shop|mobile app|erp|crm|chatbot|web application|web portal|automation|landing page|website|software|platform|system|app)\b/.test(text) ||
      detected.length > 1 || /\b(?:build|create|develop|make)\b/.test(text));
  if (!previous && !isBrief && !current.knowledge?.sales && !/^(?:hi|hey|hello|start|help|new quote)[.! ]*$/i.test(message)) return null;
  if (previous && codeLookup) return null;

  const sales = current.knowledge?.sales;
  const context = {...previous, known: {client:current.client, country:current.knowledge?.country,
      delivery:current.delivery, termsConfirmed:Boolean(current.payment && current.validity)}, brief: sales?.brief, answers: sales?.answers, lastQuestion: sales?.question,
    conversation: history.slice(-16).map(({role,text}) => ({role, text: String(text).slice(0,800)}))};
  const interpretation = await interpretQuote(message, context, knowledge.services, env);
  const model = interpretation?.value || {};
  // Explicit platform rules take precedence. Model suggestions are used for unrecognized project descriptions.
  const newPrimary = detected.some(code => /^(?:WEB|APP|ERP|AI)-/.test(code));
  let codes = previous && !newPrimary ? [...previous.codes, ...detected] :
    detected.length ? detected : previous?.codes || model.codes || [];
  if (!codes.length && model.codes) codes = model.codes;
  codes = [...new Set(codes)].filter(code => knowledge.services.some(service => service.code === code)).slice(0, 5);
  if (!codes.length) return {data: current, guidance: model, text: 'What kind of project is it, and which main features does the client need? I’ll match the scope to the pricing catalog.', sources: [], model: interpretation?.source || 'local'};
  const mode = /\b(?:from scratch|bespoke|fully custom|custom theme from scratch)\b/i.test(text) ? 'bespoke' :
    /\b(?:existing|premium|prebuilt|ready.made)\s+(?:shopify\s+)?(?:theme|template)\b/i.test(text) ? 'existing' :
      previous?.themeMode || 'unknown';
  const routes = regionMatches(message, knowledge.regions);
  const explicitCountry = /\bcountry\s*:/i.test(message) ||
    /\b(?:in|for)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\b/.test(message) && !routes.length &&
      /\b(?:country|market|region|client in|based in|pricing in|quote in)\b/i.test(message);
  const route = routes.length === 1 ? routes[0] : routes.length > 1 || explicitCountry ? null :
    knowledge.regions.find(item => item.name === current.knowledge?.country) ||
      knowledge.regions.find(item => item.region === current.knowledge?.region);
  const client = clientFrom(message) || (model.client && /\bclient\b/i.test(message) ? model.client : '');
  const delivery = deliveryFrom(message);
  const patch = {...(client ? {client} : {}), ...(delivery ? {delivery} : {})};
  if (/\b(?:use|accept|apply)\s+(?:the\s+)?suggested terms\b/i.test(message)) {
    patch.payment = '50% advance, 50% before handover';
    patch.validity = '15 days from issue';
  } else {
    const payment = message.match(/\bpayment terms\s*:\s*([^\n;]+)/i);
    const validity = message.match(/\bvalid(?:ity)?\s*(?:for|:)?\s*(\d+\s+(?:days?|weeks?|months?))/i);
    if (payment) patch.payment = payment[1].trim().slice(0, 240);
    if (validity) patch.validity = validity[1];
  }
  const entries = route ? codes.map(code => ({
    service: knowledge.services.find(row => row.code === code),
    price: knowledge.prices.find(row => row.code === code && row.region === route.region),
  })) : [];
  const review = !route || route.region === 'INTL' || ['Saudi Arabia','Qatar','New Zealand'].includes(route.name) ||
    manual.test(message) || previous?.reviewRequired || entries.some(entry => !entry.price);
  const items = !review ? entries.map(({service, price}) => ({
    description: service.code + ' — ' + service.name, scope: service.scope, quantity: 1, rate: price.price,
    ...(price.unit.toLowerCase() === 'per month' ? {billing: 'monthly'} : {}),
  })) : [];
  const oldSignature = previous?.signature;
  const canReplace = !current.items.length || Boolean(oldSignature && JSON.stringify(current.items) === oldSignature);
  if (!review && canReplace && (!current.items.length || (current.currency || 'INR') === route.currency)) {
    patch.currency = route.currency;
    patch.items = items;
    if (!current.title) patch.title = codes.includes('WEB-03') && /shopify|shopify/i.test(text + ' ' + (previous?.platform || ''))
      ? 'Shopify e-commerce proposal' : 'Project proposal';
  }
  const platform = /\bshopify\b/i.test(text) ? 'Shopify' : newPrimary ? '' : previous?.platform || '';
  const updated = applyPatch(current, patch);
  const master = {codes, themeMode: mode, platform, reviewRequired: Boolean(manual.test(message) || previous?.reviewRequired),
    ...(patch.items ? {signature: JSON.stringify(updated.items)} :
    previous?.signature ? {signature: previous.signature} : {})};
  const data = {...updated, knowledge: {...current.knowledge, region: route?.region || '',
    country: route?.name || '', serviceCodes: codes, master}};
  const sources = [...new Set([...(route ? [route.ref] : []), ...entries.flatMap(({service, price}) => [service?.ref, price?.ref].filter(Boolean))])];
  const lines = entries.filter(entry => entry.price).map(({service, price}) =>
    service.code + ' · ' + service.name + ' — ' + format(price.currency, price.price) + ' (' + price.unit + ')');
  const oneTime = entries.filter(entry => entry.price && entry.price.unit.toLowerCase() !== 'per month').reduce((sum, entry) => sum + entry.price.price, 0);
  const monthly = entries.filter(entry => entry.price?.unit.toLowerCase() === 'per month').reduce((sum, entry) => sum + entry.price.price, 0);
  let reply = 'Scope recommendation' + (platform ? ' · ' + platform : '') + '\n' +
    codes.map(code => knowledge.services.find(row => row.code === code)?.name).join(' + ');
  if (!route) reply += '\n\nWhich country is the client in? I’ll use its published regional rates.';
  else if (review) reply += '\n\nThis scope or region needs manual pricing review before a draft can be priced.';
  else {
    reply += '\n\nPublished starting rates · ' + route.name + '\n' + lines.join('\n') +
      '\n\nIndicative starting estimate: ' + format(route.currency, oneTime) + ' one-time' +
      (monthly ? ' + ' + format(route.currency, monthly) + '/month' : '') + '.';
    reply += patch.items ? '\nAdded the starting scope to the draft for review.' : '\nExisting draft items were kept. Review the estimate before changing them.';
    if (platform) {
      reply += '\nAssumes standard Shopify storefront and checkout configuration. Custom design effort needs scope confirmation. Shopify subscriptions, paid apps, themes and gateway fees are separate.';
      if (mode === 'unknown') reply += '\n\nAre we customizing an existing theme or building a bespoke theme from scratch?';
      else if (mode === 'bespoke') reply += '\nA bespoke theme needs a separate design and development estimate before final approval.';
    }
    if (!data.payment || !data.validity) reply += '\nSuggested commercial terms for review · 50% advance, 50% before handover, valid 15 days. Type “use suggested terms” to apply.';
  }
  return {data, text: reply, sources, guidance: model, model: interpretation?.source || 'local'};
}
