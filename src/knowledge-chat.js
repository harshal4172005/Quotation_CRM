const normalize = value => value.toLowerCase().replace(/e[\s-]?commerce/g, 'ecommerce')
  .replace(/web\s+sites?/g, 'website').replace(/[^a-z0-9-]+/g, ' ').trim();
const contains = (text, phrase) => Boolean(phrase) && (' ' + text + ' ').includes(' ' + phrase + ' ');
const manualTerms = /\b(?:enterprise|rush|urgent|high[- ]scale|discount|cheaper|negotiat\w*)\b/i;
const privateTerms = /\b(?:internal floor|floor price|negotiation target|negotiated target|minimum price|manual review below|max(?:imum)? auto discount|margin|private pricing)\b/i;
const formatters = new Map();

function money(currency, price) {
  if (!formatters.has(currency)) formatters.set(currency, new Intl.NumberFormat('en-IN', {style: 'currency', currency, currencyDisplay: 'code', maximumFractionDigits: 2}));
  return formatters.get(currency).format(price);
}

export function regionMatches(message, routes) {
  const normalized = normalize(message);
  const matches = routes.filter(route => route.region !== 'INTL' && [route.name, ...route.aliases].some(alias => {
    const key = normalize(alias);
    if (key.length < 3) return key !== 'in' && message.split(/[^A-Za-z0-9]/).includes(alias.toUpperCase());
    return contains(normalized, key);
  }));
  return matches.filter((route, index) => matches.findIndex(other => other.region === route.region) === index);
}

function serviceMatches(message, services) {
  const query = normalize(message);
  const exact = services.filter(row => contains(query, row.code.toLowerCase()));
  if (exact.length) return exact;
  const pieces = query.split(/\s+(?:and|plus|with|also)\s+/);
  const found = new Map();
  for (const piece of pieces) {
    const ranked = services.map(row => {
      const name = normalize(row.name);
      const score = Math.max(contains(piece, name) ? 20 + name.split(' ').length : 0,
        ...row.keywords.map(keyword => {
          const term = normalize(keyword);
          const length = term.split(' ').length;
          return contains(piece, term) ? (length > 1 ? 10 + length : 1) : 0;
        }));
      return {row, score};
    }).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score);
    for (const {row, score} of ranked) {
      if (score !== ranked[0].score) break;
      found.set(row.code, row);
    }
  }
  return [...found.values()].slice(0, 4);
}

export function retrieveQuotation(message, knowledge, current) {
  if (!knowledge) return null;
  if (privateTerms.test(message)) return {text: 'I can share the published opening price and scope. Send the service code and customer country.'};
  if (/\bfrom\s+(?:the\s+)?(?:rate\s+)?workbook\b/i.test(message)) return null;
  const context = current.knowledge || {};
  const directAdd = message.match(/^add\s+(\d+(?:\.\d{1,3})?)\s+([A-Z0-9]+(?:-[A-Z0-9]+)+)(?:\s+from\s+(?:the\s+)?knowledge base)?(?:\s+(?:in|for)\s+(.+?))?[.!]?$/i);
  const mentionedCode = /\b(?:WEB|APP|ERP|ADM|AI|AUT|INT|BOT|DATA|DEV|CLOUD|MNT|SEO|ADD)-\d+\b/i.test(message);
  const priceIntent = /\b(?:quote|quotation|price|pricing|cost|how much|catalog|catalogue|knowledge base|include[sd]?|scope|timeline)\b/i.test(message);
  const routes = regionMatches(message, knowledge.regions);
  const explicitCountry = message.match(/\bcountry\s*:\s*([^.;\n]+)/i)?.[1]?.trim();
  const services = serviceMatches(message, knowledge.services);
  const addOnCode = message.match(/\bADD-\d+\b/i)?.[0]?.toUpperCase();
  if (addOnCode) {
    const addOn = knowledge.addOns.find(row => row.code === addOnCode);
    return {text: addOn
      ? addOn.code + ' — ' + addOn.name + ' (' + addOn.applies + ', ' + addOn.model + '). The workbook does not give this add-on a regional opening price. Ask an administrator for a rate.'
      : 'That add-on code does not appear in the active knowledge base.', sources: addOn ? [addOn.ref] : []};
  }
  const addressRoute = !routes.length && current.address ? regionMatches(current.address, knowledge.regions) : [];
  const bareLocation = Boolean(routes.length) && /\b(?:in|for|country|client|customer)\b/i.test(message) ||
    routes.some(route => [route.name, ...route.aliases].some(name => normalize(name) === normalize(message)));
  if (!directAdd && !mentionedCode && !((priceIntent || routes.length) && services.length) && !(context.serviceCodes?.length && (bareLocation || explicitCountry))) return null;
  if (/\b(?:unit rate|at)\s+(?:₹|INR\s*)?[\d,]+\s*(?:each|per\b)/i.test(message) && !mentionedCode && !directAdd) return null;

  const selected = directAdd
    ? knowledge.services.filter(service => service.code === directAdd[2].toUpperCase())
    : services.length ? services : knowledge.services.filter(service => context.serviceCodes?.includes(service.code));
  if (!selected.length) return {text: 'I couldn’t identify a catalog service. Tell me the service name or code.'};
  if (routes.length > 1 || addressRoute.length > 1) return {text: 'I found more than one country or region. Which one should I price for?', context: {region: '', serviceCodes: selected.map(item => item.code)}};
  const route = routes[0] || (explicitCountry || directAdd?.[3] ? knowledge.regions.find(item => item.region === 'INTL') :
    addressRoute[0] || knowledge.regions.find(item => item.name === context.country) ||
      knowledge.regions.find(item => item.region === context.region));
  const next = {region: route?.region || '', country: route?.name || '', serviceCodes: selected.map(item => item.code)};
  if (manualTerms.test(message)) return {text: 'This request needs manual pricing review. I can show the standard regional opening price when you confirm the service and country.', context: next};
  if (!route) {
    const available = selected.map(service => service.code + ' — ' + service.name).join('\n');
    return {text: available + '\n\nWhich country is the customer in? I’ll look up the opening price for that region.', context: next, sources: selected.map(row => row.ref)};
  }

  const entries = selected.map(service => ({service, price: knowledge.prices.find(item => item.region === route.region && item.code === service.code)}));
  const priced = entries.filter(item => item.price);
  const sources = [route.ref, ...entries.flatMap(({service, price}) => [service.ref, price?.ref].filter(Boolean))];
  const scopeQuestions = knowledge.questions.filter(row => row.required === 'Conditional' &&
      selected.some(service => row.applies.split('/').some(term => normalize(service.category + ' ' + service.name).includes(normalize(term)))))
    .slice(0, 3);
  if (directAdd) {
    const match = priced[0];
    if (!match) return {text: 'That service has no opening price for the selected region.', context: next, sources};
    if (route.region === 'INTL' || ['Saudi Arabia','Qatar','New Zealand'].includes(route.name) ||
      context.needsReview && !routes.length && !addressRoute.length) {
      next.needsReview = true;
      return {text: 'This country requires a manual currency or pricing review. I can show the regional reference rate, but it needs review before being added to the quote.', context: next, sources};
    }
    if (current.items.length && (current.currency || 'INR') !== match.price.currency) {
      return {text: 'This draft already contains ' + (current.currency || 'INR') + ' items. Start a new quote to add the ' + match.price.currency + ' rate.', context: next, sources};
    }
    const {service, price} = match;
    return {
      text: 'Added ' + service.code + ' at ' + money(price.currency, price.price) + ' per unit using the ' + price.regionName + ' opening price.',
      context: next, sources, currency: price.currency,
      item: {description: service.code + ' — ' + service.name, scope: service.scope, rate: price.price, quantity: directAdd[1], ...(price.unit.toLowerCase() === 'per month' ? {billing: 'monthly'} : {})},
    };
  }

  const lines = entries.map(({service, price}) => service.code + ' — ' + service.name + '\n' + service.scope +
    (price ? '\nOpening price: ' + money(price.currency, price.price) + ' · ' + price.unit : '\nNo regional opening price was found.') +
    (service.recurring && price?.unit.toLowerCase() !== 'per month' ? '\nConfirm any recurring costs separately.' : ''));
  const review = route.region === 'INTL' || ['Saudi Arabia','Qatar','New Zealand'].includes(route.name) ||
    context.needsReview && !routes.length && !addressRoute.length;
  if (review) next.needsReview = true;
  const followup = review ? '\n\nRegional reference only. Manual pricing or currency review is required for this country.' :
    priced.length ? '\n\nTo add a rate to the draft, type “Add 1 ' + priced[0].service.code + ' from knowledge base”.' : '';
  return {
    text: 'Published regional pricing · ' + (priced[0]?.price.regionName || route.name) + '\n\n' + lines.join('\n\n') + followup,
    context: next, sources,
    discovery: !review ? scopeQuestions : [],
  };
}
