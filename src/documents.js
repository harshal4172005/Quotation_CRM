import {readSheet} from 'read-excel-file/node';
import yauzl from 'yauzl';
import PDFDocument from 'pdfkit';
import {totals} from './quote.js';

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

const format = new Intl.NumberFormat('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const money = paise => 'INR ' + format.format(paise / 100);

export function makePdf({number, data}, env = process.env) {
  const doc = new PDFDocument({size: 'A4', margin: 48, info: {Title: number + ' | P3Q Quotation'}});
  const regular = env.PDF_FONT || 'Helvetica';
  const bold = env.PDF_BOLD_FONT || 'Helvetica-Bold';
  doc.font(bold).fillColor('#302078').fontSize(26).text('P3Q');
  doc.fillColor('#171926').fontSize(20).text('Quotation');
  doc.font(regular).fontSize(11).text(number);
  doc.moveDown();
  doc.font(bold).text(data.client);
  if (data.address) doc.font(regular).text(data.address);
  doc.moveDown();
  const total = totals(data);
  for (const [index, item] of data.items.entries()) {
    const description = (index + 1) + '. ' + item.description;
    if (doc.y + doc.heightOfString(description) + 36 > doc.page.height - 48) doc.addPage();
    doc.font(bold).text(description);
    doc.font(regular).text(item.quantity + ' × ' + money(item.rate * 100) + '     ' + money(total.lines[index]));
    doc.moveDown(0.55);
  }
  doc.moveDown();
  doc.text('Subtotal  ' + money(total.subtotal), {align: 'right'});
  doc.text('GST (' + data.gst + '%)  ' + money(total.tax), {align: 'right'});
  doc.font(bold).text('Total  ' + money(total.total), {align: 'right'});
  doc.moveDown();
  doc.font(regular).text('Delivery: ' + data.delivery);
  doc.text('Validity: ' + data.validity);
  doc.text('Payment: ' + data.payment);
  if (data.notes) doc.text('Notes: ' + data.notes);
  return doc;
}

