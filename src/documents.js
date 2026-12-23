import {readSheet} from 'read-excel-file/node';
import yauzl from 'yauzl';
export {makePdf} from './proposal-pdf.js';

export function inspectWorkbook(bytes) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, {lazyEntries: true}, (error, zip) => {
      if (error) return reject(new Error('Choose a valid .xlsx workbook.'));
      let total = 0;
      zip.on('error', reject);
      zip.on('end', resolve);
      zip.on('entry', entry => {
        total += entry.uncompressedSize;
        if (total > 8_000_000 || zip.entryCount > 200 || entry.generalPurposeBitFlag & 1) {
          zip.close();
          reject(new Error('The workbook exceeds the supported size or is password protected.'));
          return;
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) {
            zip.close();
            reject(streamError);
            return;
          }
          stream.on('error', error => {
            zip.close();
            reject(error);
          });
          stream.on('end', () => zip.readEntry());
          stream.resume();
        });
      });
      zip.readEntry();
    });
  });
}

export async function readWorkbook(bytes) {
  await inspectWorkbook(bytes);
  const sheet = await readSheet(bytes);
  if (!sheet.length || sheet.length > 101 || sheet.some(row => row.length > 30)) {
    throw new Error('Use a header and up to 100 item rows in the first sheet.');
  }
  const columns = {};
  const headers = {
    description: ['description', 'item', 'product'],
    quantity: ['quantity', 'qty'],
    rate: ['rate', 'unit rate', 'unit price', 'price'],
  };
  sheet[0].forEach((cell, col) => {
    const label = String(cell ?? '').trim().toLowerCase();
    for (const [field, names] of Object.entries(headers)) {
      if (names.includes(label)) columns[field] = col;
    }
  });
  if (Object.keys(columns).length !== 3) throw new Error('Use Description, Quantity, and Rate headers in row 1.');
  const items = [];
  for (const row of sheet.slice(1)) {
    const item = Object.fromEntries(Object.entries(columns).map(([field, col]) => [field, row[col]]));
    if (Object.values(item).every(value => value == null || value === '')) continue;
    if (Object.values(item).some(value => typeof value === 'object')) throw new Error('Replace formulas and formatted cells with plain values.');
    items.push(item);
  }
  if (!items.length) throw new Error('Add at least one item to the workbook.');
  return items;
}
