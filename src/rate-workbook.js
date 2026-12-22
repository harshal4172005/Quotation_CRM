import readExcelFile from 'read-excel-file/node';
import writeExcelFile from 'write-excel-file/node';
import {inspectWorkbook} from './documents.js';
import {number} from './quote.js';
import {maxRateRows, rateFields} from '../public/rate-fields.js';

const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function validate(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), {status});
}

function normalizeRows(rows) {
  validate(Array.isArray(rows) && rows.length <= maxRateRows, 'Use up to ' + maxRateRows + ' rate rows.');
  const codes = new Set();
  return rows.map((row, index) => {
    const output = {};
    const prefix = 'Rate row ' + (index + 1) + ': ';
    for (const {key, label, limit} of rateFields) {
      const value = row?.[key] ?? '';
      if (key === 'rate') {
        try {
          output.rate = number(value, 1_000_000, 2);
        } catch {
          throw new Error(prefix + 'enter a valid INR rate with up to two decimals.');
        }
        continue;
      }
      validate(typeof value === 'string' || typeof value === 'number', prefix + 'enter plain text for ' + label.toLowerCase() + '.');
      output[key] = String(value).trim();
      validate(output[key].length <= limit, prefix + label + ' is too long.');
    }
    validate(output.code && output.description && output.unit, prefix + 'code, description and unit are required.');
    const canonical = output.code.toLowerCase();
    validate(!codes.has(canonical), prefix + 'code must be unique.');
    codes.add(canonical);
    return output;
  });
}

function toRateRows(sheet) {
  validate(sheet.length, 'The selected sheet is empty.');
  const header = sheet[0].map(cell => String(cell ?? '').trim().toLowerCase());
  const columns = rateFields.map(field => header.findIndex(cell => [field.label.toLowerCase(), ...field.aliases].includes(cell)));
  validate([0, 1, 2, 5].every(index => columns[index] >= 0), 'Row 1 needs Code, Description, Unit, and Rate headers. Area and Project type are optional.');
  return normalizeRows(sheet.slice(1).filter(row => columns.some(col => col >= 0 && row[col] !== null && row[col] !== undefined && row[col] !== ''))
    .map(row => Object.fromEntries(rateFields.map(({key}, index) => [key, row[columns[index]]]))));
}

async function readSource(bytes) {
  await inspectWorkbook(bytes);
  try {
    const sheets = await readExcelFile(bytes);
    validate(sheets.length && sheets.length <= 20, 'Upload a workbook with up to 20 sheets.');
    validate(sheets.every(({data}) => data.length <= 1000 && data.every(row => row.length <= 80)), 'Source sheets support up to 1,000 rows and 80 columns.');
    return sheets;
  } catch (error) {
    if (error.status) throw error;
    throw new Error('The workbook could not be read. Save it as an unprotected .xlsx file in Excel and upload again.');
  }
}

export function rateWorkbook(store) {
  const {get, all, run, transaction, activity} = store;
  function current() {
    return get('SELECT * FROM rate_workbook WHERE id = 1');
  }

  function adminView() {
    const row = current();
    return {
      revision: row.revision,
      publishedVersion: row.published_version,
      publishedCount: JSON.parse(row.published_rows).length,
      updated: row.updated,
      rows: JSON.parse(row.draft_rows),
      sources: all('SELECT id, name, sheets, uploaded FROM rate_sources ORDER BY id DESC').map(source => ({...source, sheets: JSON.parse(source.sheets)})),
    };
  }

  function published(query) {
    const row = current();
    const term = typeof query === 'string' ? query.toLowerCase().trim().slice(0, 100) : '';
    const rows = JSON.parse(row.published_rows).filter(item =>
      [item.code, item.description, item.unit, item.area, item.project].some(value => value.toLowerCase().includes(term)));
    return {version: row.published_version, rows};
  }

  function requireRevision(expected) {
    const row = current();
    validate(row.revision === expected, 'The rate workbook changed. Reload before saving.', 409);
    return row;
  }

  function save(rows, expected, user) {
    const normalized = normalizeRows(rows);
    transaction(() => {
      requireRevision(expected);
      run('UPDATE rate_workbook SET draft_rows = ?, revision = revision + 1, updated = CURRENT_TIMESTAMP WHERE id = 1', JSON.stringify(normalized));
      activity(user, null, 'Rate workbook draft saved', normalized.length + ' rows');
    });
    return adminView();
  }

  function publish(expected, enabled, user) {
    validate(typeof enabled === 'boolean', 'Choose whether to publish rates.');
    transaction(() => {
      const row = requireRevision(expected);
      const rows = enabled ? row.draft_rows : '[]';
      if (enabled) validate(JSON.parse(rows).length, 'Save at least one rate before publishing.');
      run('UPDATE rate_workbook SET published_rows = ?, published_version = published_version + 1, revision = revision + 1, updated = CURRENT_TIMESTAMP WHERE id = 1', rows);
      activity(user, null, enabled ? 'Rate workbook published' : 'Rate workbook unpublished', 'Version ' + (row.published_version + 1));
    });
    return adminView();
  }

  async function upload(bytes, filename, user) {
    validate(Buffer.isBuffer(bytes) && bytes.length, 'Choose an .xlsx workbook.');
    const name = String(filename || 'Workbook.xlsx').replace(/[\\/\r\n]/g, '_').slice(0, 140);
    validate(/\.xlsx$/i.test(name), 'Upload an .xlsx workbook.');
    const sheets = await readSource(bytes);
    transaction(() => {
      run('INSERT INTO rate_sources (name, sheets, document) VALUES (?,?,?)',
        name, JSON.stringify(sheets.map(({sheet, data}) => ({name: sheet, rows: data.length}))), bytes);
      activity(user, null, 'Rate workbook source uploaded', name);
    });
    return adminView();
  }

  function source(id) {
    const row = get('SELECT name, document FROM rate_sources WHERE id = ?', id);
    validate(row, 'Workbook source not found.', 404);
    return {name: row.name, bytes: Buffer.from(row.document)};
  }

  async function sheet(id, name, importRows) {
    validate(typeof name === 'string', 'Choose a worksheet.');
    const sheets = await readExcelFile(source(id).bytes);
    const selected = sheets.find(entry => entry.sheet === name);
    validate(selected, 'Worksheet not found.', 404);
    if (importRows) return {rows: toRateRows(selected.data)};
    return {
      rows: selected.data.slice(0, 30).map(row => row.slice(0, 20).map(value => value == null ? '' : String(value))),
      total: selected.data.length,
    };
  }

  async function exportXlsx() {
    const headings = rateFields.map(field => ({value: field.label, fontWeight: 'bold'}));
    const rows = JSON.parse(current().draft_rows).map(row => rateFields.map(({key}) =>
      key === 'rate' ? {value: row[key], format: '0.00'} : {value: row[key]}));
    return writeExcelFile([headings, ...rows], {sheet: 'Quotation Rates'}).toBuffer();
  }

  return {adminView, published, save, publish, upload, source, sheet, exportXlsx, contentType};
}
