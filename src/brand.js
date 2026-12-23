import {readFileSync} from 'node:fs';

const svg = readFileSync(new URL('../public/p3q-mark.svg', import.meta.url), 'utf8');
const paths = [...svg.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map(match => match[1]);

export function drawP3QMark(doc, x, y, width) {
  doc.save().translate(x, y).scale(width / 180);
  for (const path of paths.slice(0, 2)) doc.path(path).fillColor('#111111').fill('even-odd');
  for (const path of paths.slice(2)) doc.path(path).lineWidth(5).lineCap('round').strokeColor('#111111').stroke();
  doc.circle(137, 35, 4.5).fillColor('#f2552c').fill();
  doc.restore();
}
