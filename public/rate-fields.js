export const rateFields = [
  {key: 'code', label: 'Code', limit: 48, aliases: ['sku', 'item code']},
  {key: 'description', label: 'Description', limit: 240, aliases: ['item', 'product', 'service']},
  {key: 'unit', label: 'Unit', limit: 32, aliases: ['uom']},
  {key: 'area', label: 'Area', limit: 80, aliases: ['city', 'district', 'region']},
  {key: 'project', label: 'Project type', limit: 80, aliases: ['project', 'category']},
  {key: 'rate', label: 'Rate', aliases: ['unit rate', 'unit price', 'price', 'rate (inr)']},
];

export const maxRateRows = 250;
