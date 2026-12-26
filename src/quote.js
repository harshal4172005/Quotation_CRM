export const fields = {
  objective: 'project goal',
  firstLook: 'first look',
  team: 'project team',
  technology: 'proposed technology',
  support: 'after-launch support',
  runningCosts: 'third-party charges',
  milestones: 'payment milestones',
  clientQuestions: 'client questions',
  client: 'client name',
  address: 'client address',
  gst: 'GST rate',
  delivery: 'delivery terms',
  validity: 'quotation validity',
  payment: 'payment terms',
  notes: 'additional notes',
  title: 'proposal title',
  deliverables: 'deliverables',
  assumptions: 'assumptions',
  exclusions: 'exclusions',
};

export const currencies = ['INR','USD','CAD','GBP','EUR','AED','AUD','SGD'];

export function blankQuote() {
  return {client: '', address: '', items: [], gst: 0, delivery: '', validity: '', payment: '', notes: '', currency: 'INR'};
}

export function number(value, max, decimals) {
  if (typeof value === 'string' && /^[\d,.]+$/.test(value.trim())) {
    value = Number(value.replaceAll(',', ''));
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
    throw new Error('Enter a valid number within the supported range.');
  }
  const scaled = value * 10 ** decimals;
  if (Math.abs(Math.round(scaled) - scaled) > 0.0001) throw new Error('Too many decimal places.');
  return value;
}

function text(value, max) {
  if (typeof value !== 'string' || value.trim().length > max) throw new Error('Invalid quotation text.');
  return value.trim();
}

export function applyPatch(current, patch) {
  const result = {...current};
  if ('currency' in patch) {
    if (!currencies.includes(patch.currency)) throw new Error('Choose a supported quotation currency.');
    if (current.items.length && patch.currency !== (current.currency || 'INR')) {
      throw new Error('Start a new quotation to use a different currency.');
    }
    result.currency = patch.currency;
  }
  for (const key of Object.keys(fields)) {
    if (!(key in patch)) continue;
    result[key] = key === 'gst'
      ? patch.gst == null ? null : number(patch.gst, 100, 2)
      : text(patch[key], ['objective','team','technology','support','runningCosts','milestones','clientQuestions','notes','deliverables','assumptions','exclusions'].includes(key) ? 1200 : key === 'title' ? 100 : 240);
  }
  if ('items' in patch) {
    if (!Array.isArray(patch.items) || patch.items.length > 100) throw new Error('A quotation supports up to 100 line items.');
    result.items = patch.items.map(item => {
      const description = text(item?.description, 240);
      const quantity = number(item?.quantity, 10_000, 3);
      const rate = number(item?.rate, 1_000_000, 2);
      if (!description || !quantity) throw new Error('Each item needs a description and positive quantity.');
      if (item.billing !== undefined && !['once','monthly'].includes(item.billing)) throw new Error('Choose one-time or monthly billing.');
      const scope = item.scope === undefined ? '' : text(item.scope, 500);
      return {description, quantity, rate, ...(scope ? {scope} : {}), ...(item.billing === 'monthly' ? {billing: 'monthly'} : {})};
    });
  }
  if (result.milestones) {
    if (result.items.length && result.items.every(item => item.billing === 'monthly')) throw new Error('A payment schedule needs a one-time price.');
    paymentPlan(result);
  }
  return result;
}

export function missing(quote) {
  const required = ['client'];
  if (!quote.delivery && !quote.firstLook && !quote.knowledge?.dialogue?.omit?.includes('delivery')) required.push('delivery');
  if (!quote.payment && !quote.milestones) required.push('payment');
  return [...(quote.items.length ? [] : ['line items']), ...required
    .filter(key => quote[key] === '' || quote[key] === null)
    .map(key => key === 'gst' && (quote.currency || 'INR') !== 'INR' ? 'tax rate' : fields[key])];
}

export function totals(quote) {
  function rounded(amount, denominator) {
    return (amount + denominator / 2n) / denominator;
  }
  const lines = quote.items.map(item => rounded(
    BigInt(Math.round(item.quantity * 1000)) * BigInt(Math.round(item.rate * 100)), 1000n,
  ));
  const calculate = subtotal => {
    const tax = rounded(subtotal * BigInt(Math.round((quote.gst ?? 0) * 100)), 10_000n);
    return {subtotal: Number(subtotal), tax: Number(tax), total: Number(subtotal + tax)};
  };
  const subtotal = lines.reduce((sum, line, index) => sum + (quote.items[index].billing === 'monthly' ? 0n : line), 0n);
  const monthly = lines.reduce((sum, line, index) => sum + (quote.items[index].billing === 'monthly' ? line : 0n), 0n);
  return {lines: lines.map(Number), ...calculate(subtotal), ...(quote.items.some(item => item.billing === 'monthly') ? {monthly: calculate(monthly)} : {})};
}

export function localExtraction(message, current) {
  const patch = {};
  const patterns = {
    client: /(?:\bclient\s*:\s*|\bquotation for\s+)([^.\n;]+(?:\.(?=\s+(?:ltd|limited)\b)[^.\n;]+)?)/i,
    gst: /\b(?:GST|tax)(?:\s*(?:rate|at))?\s*:?\s*(\d+(?:\.\d+)?)\s*%/i,
    address: /(?:^|\n)\s*address\s*:\s*([^\n;]+)/i,
    delivery: /\bdelivery\s*(?:in|within|:)\s*([^.\n;]+)/i,
    validity: /\bvalid(?:ity)?\s*(?:for|:)?\s*(\d+\s+(?:days?|weeks?|months?))/i,
    payment: /\bpayment(?:\s+terms)?\s*:\s*([^\n;]+)/i,
    notes: /(?:^|\n)\s*notes\s*:\s*([^\n]+)/i,
    title: /(?:^|\n)\s*title\s*:\s*([^\n]+)/i,
    deliverables: /(?:^|\n)\s*deliverables\s*:\s*([^\n]+)/i,
    assumptions: /(?:^|\n)\s*assumptions\s*:\s*([^\n]+)/i,
    exclusions: /(?:^|\n)\s*exclusions\s*:\s*([^\n]+)/i,
  };
  for (const [key, pattern] of Object.entries(patterns)) {
    const match = message.match(pattern);
    if (match) patch[key] = match[1].trim();
  }
  if (!patch.payment && /^(?:\d+%\s+advance|net\s+\d+|100%\s+within)/i.test(message)) patch.payment = message.trim();
  const items = [...message.matchAll(/(?:^|[.\n;]\s*)(?:add\s+|append\s+)?(\d+(?:\.\d+)?)\s+([^@.\n;]+?)\s+(?:at|@)\s*(?:₹|INR|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)(?:\s+each\b|(?=[.\n;]|$))/gi)];
  if (items.length && (current.currency || 'INR') === 'INR') {
    const parsed = items.map(([, quantity, description, rate]) => ({quantity, description, rate}));
    patch.items = /^(?:add|append)\b/i.test(message) ? [...current.items, ...parsed] : parsed;
  }
  return patch;
}

// Compute percentages in hundredths of a percent. Allocate the rounding remainder
// to the final invoice so that the displayed amounts reconcile to the quote.
export function paymentPlan(data) {
  if (!data.milestones) return [];
  const rows = data.milestones.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const match = line.match(/^(.{1,90}?)\s*[:|]\s*(\d{1,3}(?:\.\d{1,2})?)\s*%$/);
    if (!match || !Number(match[2])) throw new Error('Write each payment on a separate line, for example Advance: 25%.');
    return {label:match[1].trim(), share:Math.round(Number(match[2]) * 100)};
  });
  if (rows.reduce((sum,row) => sum + row.share,0) !== 10000) throw new Error('Payment percentages must add up to 100%.');
  const amount = BigInt(totals(data).total);
  let cumulative = 0n, paid = 0n;
  return rows.map(({label, share}) => {
    cumulative += BigInt(share);
    const due = (amount * cumulative + 5000n) / 10000n;
    const value = Number(due - paid);
    paid = due;
    return {label, percent:share / 100, value};
  });
}
