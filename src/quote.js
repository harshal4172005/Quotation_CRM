export const fields = {
  client: 'client name',
  address: 'client address',
  gst: 'GST rate',
  delivery: 'delivery terms',
  validity: 'quotation validity',
  payment: 'payment terms',
  notes: 'additional notes',
};

export function blankQuote() {
  return {client: '', address: '', items: [], gst: null, delivery: '', validity: '', payment: '', notes: ''};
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
  for (const key of Object.keys(fields)) {
    if (!(key in patch)) continue;
    result[key] = key === 'gst'
      ? patch.gst == null ? null : number(patch.gst, 100, 2)
      : text(patch[key], key === 'notes' ? 1200 : 240);
  }
  if ('items' in patch) {
    if (!Array.isArray(patch.items) || patch.items.length > 100) throw new Error('A quotation supports up to 100 line items.');
    result.items = patch.items.map(item => {
      const description = text(item?.description, 240);
      const quantity = number(item?.quantity, 10_000, 3);
      const rate = number(item?.rate, 1_000_000, 2);
      if (!description || !quantity) throw new Error('Each item needs a description and positive quantity.');
      return {description, quantity, rate};
    });
  }
  return result;
}

export function missing(quote) {
  const required = ['client', 'gst', 'delivery', 'validity', 'payment'];
  return [...(quote.items.length ? [] : ['line items']), ...required
    .filter(key => quote[key] === '' || quote[key] === null)
    .map(key => fields[key])];
}

export function totals(quote) {
  function rounded(amount, denominator) {
    return (amount + denominator / 2n) / denominator;
  }
  const lines = quote.items.map(item => rounded(
    BigInt(Math.round(item.quantity * 1000)) * BigInt(Math.round(item.rate * 100)), 1000n,
  ));
  const subtotal = lines.reduce((sum, line) => sum + line, 0n);
  const tax = rounded(subtotal * BigInt(Math.round((quote.gst ?? 0) * 100)), 10_000n);
  return {lines: lines.map(Number), subtotal: Number(subtotal), tax: Number(tax), total: Number(subtotal + tax)};
}

export function localExtraction(message, current) {
  const patch = {};
  const patterns = {
    client: /(?:\bclient\s*:\s*|\bquotation for\s+)([^.\n;]+(?:\.(?=\s+(?:ltd|limited)\b)[^.\n;]+)?)/i,
    gst: /\bGST(?:\s*(?:rate|at))?\s*:?\s*(\d+(?:\.\d+)?)\s*%/i,
    address: /(?:^|\n)\s*address\s*:\s*([^\n;]+)/i,
    delivery: /\bdelivery\s*(?:in|within|:)\s*([^.\n;]+)/i,
    validity: /\bvalid(?:ity)?\s*(?:for|:)?\s*(\d+\s+(?:days?|weeks?|months?))/i,
    payment: /\bpayment(?:\s+terms)?\s*:\s*([^\n;]+)/i,
    notes: /(?:^|\n)\s*notes\s*:\s*([^\n]+)/i,
  };
  for (const [key, pattern] of Object.entries(patterns)) {
    const match = message.match(pattern);
    if (match) patch[key] = match[1].trim();
  }
  if (!patch.payment && /^(?:\d+%\s+advance|net\s+\d+|100%\s+within)/i.test(message)) patch.payment = message.trim();
  const items = [...message.matchAll(/(?:^|[.\n;]\s*)(?:add\s+|append\s+)?(\d+(?:\.\d+)?)\s+([^@.\n;]+?)\s+(?:at|@)\s*(?:₹|INR|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)(?:\s+each\b|(?=[.\n;]|$))/gi)];
  if (items.length) {
    const parsed = items.map(([, quantity, description, rate]) => ({quantity, description, rate}));
    patch.items = /^(?:add|append)\b/i.test(message) ? [...current.items, ...parsed] : parsed;
  }
  return patch;
}

