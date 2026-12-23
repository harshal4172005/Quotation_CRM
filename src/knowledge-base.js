import readExcelFile from 'read-excel-file/node';
import {inspectWorkbook} from './documents.js';
import {number} from './quote.js';

const currencyCodes = new Set(['INR','USD','CAD','GBP','EUR','AED','AUD','SGD']);
const compact = value => String(value ?? '').trim().slice(0, 500);
const list = value => compact(value).split(/[,|]/).map(entry => entry.trim()).filter(Boolean);
const active = row => compact(row['Active?']).toLowerCase() === 'yes';
const codePattern = /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/;

function table(sheets, sheet, key) {
  const data = sheets.find(entry => entry.sheet === sheet)?.data;
  const start = data?.findIndex(row => row.includes(key));
  if (!(start >= 0)) throw new Error('Missing ' + sheet + ' table with a ' + key + ' column.');
  return data.slice(start + 1).flatMap((row, index) => {
    const result = Object.fromEntries(data[start].map((header, col) => [header, row[col]]));
    return compact(result[key]) ? [{...result, ref: sheet + ' · row ' + (start + index + 2)}] : [];
  });
}

export async function importKnowledge(bytes) {
  if (!bytes.length || bytes.length > 1_048_576) throw new Error('Choose an .xlsx file up to 1 MB.');
  await inspectWorkbook(bytes);
  const sheets = await readExcelFile(bytes);
  const services = table(sheets, 'Services Catalog', 'Service Code').filter(active)
    .map(row => ({
      code: compact(row['Service Code']), name: compact(row.Service), category: compact(row.Category),
      scope: compact(row['What the client receives']), keywords: list(row['Discovery Keywords']),
      pricingModel: compact(row['Pricing Model']), recurring: compact(row['Recurring?']).toLowerCase() === 'yes', ref: row.ref,
    }));
  const codes = new Set(services.map(row => row.code));
  if (codes.size !== services.length || !services.length || services.some(row => !codePattern.test(row.code) || !row.name || !row.scope)) {
    throw new Error('The Services Catalog needs unique service codes, names and scopes.');
  }
  const prices = table(sheets, 'Regional Price Matrix', 'RAG Key').filter(row => active(row) && codes.has(compact(row['Service Code'])))
    .map(row => ({
      region: compact(row['Region Code']), code: compact(row['Service Code']), currency: compact(row.Currency),
      price: number(row['Opening Quote'], 1_000_000, 2), unit: compact(row['Pricing Unit']),
      regionName: compact(row['Country / Region']), ref: row.ref,
    }));
  if (!prices.length || prices.some(row => !row.region || !row.unit || !currencyCodes.has(row.currency)) ||
    new Set(prices.map(row => row.region + ':' + row.code)).size !== prices.length) {
    throw new Error('Regional price rows need unique region-and-service keys, validated currencies and pricing units.');
  }
  const regions = table(sheets, 'Country Router', 'Input Country').filter(active)
    .map(row => ({
      name: compact(row['Input Country']), region: compact(row['Region Code']), currency: compact(row.Currency),
      aliases: list(row['Aliases / Examples']), ref: row.ref,
    }));
  if (!regions.length || regions.some(row => !prices.some(price => price.region === row.region && price.currency === row.currency))) {
    throw new Error('Each country must point to an active region using the same currency.');
  }
  const questions = table(sheets, 'Discovery Questions', 'Question ID').map(row => ({
    question: compact(row.Question), required: compact(row['Required?']), applies: compact(row['Applies To']), stage: compact(row.Stage), ref: row.ref,
  })).filter(row => row.question);
  const addOns = table(sheets, 'Add-ons', 'Add-on Code').map(row => ({
    code: compact(row['Add-on Code']), name: compact(row['Add-on']), applies: compact(row['Applicable To']),
    model: compact(row['Pricing Model']), ref: row.ref,
  })).filter(row => row.name);
  return {services, prices, regions, questions, addOns};
}

export function knowledgeStore(store) {
  function current() {
    const saved = store.get('SELECT id, name, imported, data FROM quotation_knowledge ORDER BY id DESC LIMIT 1');
    return saved ? {...JSON.parse(saved.data), version: saved.id, name: saved.name, imported: saved.imported} : null;
  }

  async function publish(bytes, filename, actor) {
    const name = String(filename || 'P3Q Knowledge Base.xlsx').replace(/[\\/\r\n]/g, '_').slice(0, 180);
    if (!/\.xlsx$/i.test(name)) throw new Error('Choose a knowledge workbook in .xlsx format.');
    const data = await importKnowledge(bytes);
    store.transaction(() => {
      store.run('INSERT INTO quotation_knowledge (name, data) VALUES (?,?)', name, JSON.stringify(data));
      if (actor) store.activity(actor, null, 'Quotation knowledge workbook published', name);
    });
    return current();
  }

  function updatePrices(rows, version, actor) {
    return store.transaction(() => {
      const base = current();
      if (!base || base.version !== version) throw Object.assign(new Error('Pricing changed. Reload the workspace before publishing.'), {status: 409});
      if (!Array.isArray(rows) || rows.length !== base.prices.length) throw new Error('Submit the complete price matrix.');
      const edits = new Map();
      for (const row of rows) {
        const key = row.region + ':' + row.code;
        if (edits.has(key)) throw new Error('Duplicate regional price.');
        edits.set(key, number(row.price, 1_000_000, 2));
      }
      let changed = 0;
      const prices = base.prices.map(row => {
        const price = edits.get(row.region + ':' + row.code);
        if (price === undefined) throw new Error('A regional price is missing.');
        if (price !== row.price) changed++;
        return {...row, price, ...(price !== row.price ? {ref: row.ref.replace(/ · admin override$/, '') + ' · admin override'} : {})};
      });
      if (!changed) throw new Error('No prices have changed.');
      const data = {services: base.services, prices, regions: base.regions, questions: base.questions, addOns: base.addOns};
      store.run('INSERT INTO quotation_knowledge (name, data) VALUES (?,?)', base.name, JSON.stringify(data));
      store.activity(actor, null, 'Regional prices updated', changed + ' prices · Version ' + (base.version + 1));
      return current();
    });
  }

  return {current, publish, updatePrices};
}

export function knowledgeSummary(knowledge) {
  return knowledge && {
    name: knowledge.name, version: knowledge.version, imported: knowledge.imported,
    services: knowledge.services.length, prices: knowledge.prices.length,
    regions: new Set(knowledge.prices.map(row => row.region)).size,
  };
}
