const rupees = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR', maximumFractionDigits: 2});
const common = new Set((
  'a about all am an and any are as at be can could describe detail do does explain find for from give how i in include included includes is it list me much of on or our per please project provide price pricing quote quotation rate rates cost show tell the this to use what which with workbook published catalogue catalog have has available package packages details'
).split(' '));

function words(value) {
  return (value.toLowerCase().replace(/\bweb\s+site\b/g, 'website').match(/[\p{L}\p{N}]+/gu) || [])
    .map(word => word.length > 4 ? word.replace(/s$/, '') : word);
}

function mentionsCode(message, code) {
  const escaped = code.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
  const prefix = code.length < 3 || common.has(code.toLowerCase()) ? '\\bcode\\s+' : '(?:^|[^\\p{L}\\p{N}_-])';
  return new RegExp(prefix + escaped + '(?=$|[^\\p{L}\\p{N}_-])', 'iu').test(message);
}

export function workbookRequest(message, published) {
  const add = message.match(/^add\s+(\d+(?:\.\d{1,3})?)\s+(.+?)\s+from\s+(?:the\s+)?(?:rate\s+)?workbook[.!]?$/i);
  if (add) {
    const [, quantity, code] = add;
    const rate = published.rows.find(row => row.code.toLowerCase() === code.toLowerCase());
    return rate ? {rate, quantity} : {text: 'I couldn’t find that published code. Use Published rates to see the available items.'};
  }

  const question = /^(?:please\s+)?(?:what\b|what['’]s|how much\b|how is\b|does\b|do\b|is\b|are\b|which\b|tell me\b|show\b|list\b|describe\b|can you (?:show|tell|find|list)\b)/i.test(message);
  if (!question) return null;

  const exact = published.rows.filter(row => mentionsCode(message, row.code));
  const requested = [...new Set(words(message).filter(word => !common.has(word)))];
  const candidates = published.rows.map(row => {
    const fields = new Set(words([row.description, row.area, row.project, row.unit].join(' ')));
    return {row, score: requested.filter(word => fields.has(word)).length};
  }).filter(candidate => candidate.score > 0).sort((a, b) => b.score - a.score);
  const catalogQuestion = /\b(?:workbook|published|catalog(?:ue)?|packages?|rates?|pricing|price|cost|how much|include[sd]?)\b/i.test(message);
  if (!exact.length && !candidates.length && !catalogQuestion) return null;

  const best = candidates[0]?.score;
  const matches = exact.length ? exact : candidates.filter(candidate => candidate.score === best).map(candidate => candidate.row);
  if (!matches.length) {
    return {text: published.rows.length
      ? 'I couldn’t match that to a published rate. Try the item code or its description, area, or project type.'
      : 'There are no published rates yet. Ask an administrator to publish the rate workbook.'};
  }

  const rows = matches.slice(0, 3);
  const listings = rows.map(row => {
    const details = [row.area, row.project].filter(Boolean);
    return row.code + ' — ' + row.description + '\n' + rupees.format(row.rate) + ' per ' + row.unit +
      (details.length ? ' · ' + details.join(' · ') : '');
  });
  const intro = exact.length || best === requested.length ? 'From the published rate workbook' : 'Closest matches in the published rate workbook';
  const tail = matches.length > rows.length ? '\n\nMore entries match. Include the item code, area, or project type to narrow it down.' :
    matches.length > 1 ? '\n\nUse the item code to pick a package.' : '';
  return {text: intro + ' (version ' + published.version + ').\n\n' + listings.join('\n\n') + tail};
}
