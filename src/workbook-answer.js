import {regionMatches} from './knowledge-chat.js';

function words(text) {
  return new Set(text.toLowerCase().replace(/e[- ]?commerce|online store|shopify/g, 'ecommerce')
    .replace(/razorpay|stripe/g, 'payment gateway').match(/[a-z0-9-]+/g)
    ?.filter(word => word.length > 2 && !/^(?:what|the|how|does|for|and|with|can|our|this|that|are|from|have|price|cost|much|include|included|scope)$/.test(word)) || []);
}

export function workbookAnswer(message, book, draft) {
  if (!book || !/\b(?:how much|what|which|does|includes?|included|scope|cost|price|pricing|compare|tell me about|add-ons?)\b/i.test(message) ||
      /\b(?:build|create|make|needs?|wants?|add \d|margin|floor|discount|negotiat\w*|private|internal|urgent|workbook)\b/i.test(message)) return null;
  const query = words(message);
  const context = draft.knowledge || {};
  const countries = regionMatches(message, book.regions);
  const country = countries.length ? countries[0] : book.regions.find(row => row.name === context.country);
  const ranked = book.services.map(service => {
    const names = words([service.name, ...(service.keywords || [])].join(' '));
    const scope = words(service.scope);
    let score = query.has(service.code.toLowerCase()) ? 100 : 0;
    for (const term of query) score += names.has(term) ? 5 : scope.has(term) ? 2 : 0;
    return {service, score};
  }).sort((a,b) => b.score - a.score);
  const best = ranked[0]?.score || 0;
  const rows = best >= 4 ? ranked.filter(row => row.score === best).slice(0,5).map(row => row.service) :
    book.services.filter(row => context.serviceCodes?.includes(row.code)).slice(0,5);
  if (!rows.length) return null;
  if (best < 4 && query.size && !/^(?:what is the price|how much|what is included|what does it include|what is the scope)[?. ]*$/i.test(message)) {
    return {text: 'I couldn�t verify that detail in the published workbook. Please confirm it with the project team before promising it.', sources: []};
  }
  if (countries.length > 1) return {text:'Which client country should I use for this estimate?', sources:[]};
  const sources = new Set();
  const lines = rows.map(row => {
    sources.add(row.ref);
    const price = country && book.prices.find(p => p.region === country.region && p.currency === country.currency && p.code === row.code);
    let line = row.name + '\n' + row.scope;
    if (price && country.region !== 'INTL' && !['Saudi Arabia','Qatar','New Zealand'].includes(country.name)) {
      sources.add(country.ref);
      sources.add(price.ref);
      line += '\nStarting price in ' + country.name + ' · ' + new Intl.NumberFormat('en-IN',{style:'currency',currency:price.currency}).format(price.price) + ' · ' + price.unit;
    } else if (country) line += '\nAsk an administrator to confirm pricing for this market.';
    return line;
  });
  if (!country) lines.push('Which country is the client in?');
  if (context.sales?.asked) lines.push('Your draft is unchanged. You can continue with the previous question.');
  return {text:lines.join('\n\n'), sources:[...sources].filter(Boolean),
    context: context.master ? context : {...context, serviceCodes:rows.map(row => row.code), country:country?.name || '', region:country?.region || ''}};
}
