import PDFDocument from 'pdfkit';
import {totals, paymentPlan} from './quote.js';
import {drawP3QMark} from './brand.js';

const palette = {paper: '#F2EFE8', card: '#FAF8F3', ink: '#191918', muted: '#56534D', line: '#CDC7BC', gold: '#986000'};
const formatter = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 2});
const dateFormat = new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone: 'UTC'});

export function makePdf({number, data, created, updated}, env = process.env, questionsOnly = false) {
  const doc = new PDFDocument({size: 'A4', margin: 0, autoFirstPage: false, info: {Title: number + (questionsOnly ? ' | Client questions' : ' | P3Q Quotation')}});
  const regular = env.PDF_FONT || 'Helvetica';
  const bold = env.PDF_BOLD_FONT || 'Helvetica-Bold';
  const currency = data.currency || 'INR';
  const money = minor => currency + ' ' + formatter.format(minor / 100);
  const dateValue = new Date((updated || created || '').replace(' ', 'T') + 'Z');
  const left = 42;
  let page = 0, y, right, bottom, width;

  function draw(value, x, top, column, {size = 10, strong = false, color = palette.ink, align = 'left'} = {}) {
    doc.font(strong ? bold : regular).fontSize(size).fillColor(color).text(String(value), x, top, {width: column, align});
    return doc.y;
  }
  function measure(value, column, size = 10, strong = false) {
    return doc.font(strong ? bold : regular).fontSize(size).heightOfString(String(value), {width: column});
  }
  function rule(top, x = left, end = right, color = palette.line) {
    doc.strokeColor(color).lineWidth(.6).moveTo(x, top).lineTo(end, top).stroke();
  }
  function label(value, x, top, column) {
    return draw(value.toUpperCase(), x, top, column, {size: 9, color: palette.gold});
  }
  function startPage() {
    doc.addPage();
    page += 1;
    right = doc.page.width - left;
    width = right - left;
    bottom = doc.page.height - 57;
    doc.rect(0, 0, doc.page.width, doc.page.height).fill(palette.paper);
    drawP3QMark(doc, left, 28, 76);
    rule(72, left, right, palette.ink);
    rule(doc.page.height - 38);
    doc.font(regular).fillColor(palette.muted).fontSize(8);
    doc.text('P3Q  •  p3q.in', left, doc.page.height - 29, {lineBreak: false});
    doc.text(String(page).padStart(2, '0'), right - 22, doc.page.height - 29, {width: 22, align: 'right', lineBreak: false});
    y = 100;
  }
  function continueAt(section) {
    startPage();
    label(number, left, y, width);
    y = draw(section, left, y + 15, width, {size: 21, strong: true}) + 20;
  }

  startPage();
  if (questionsOnly) {
    label(number + '   /   Client questions', left, y, width);
    y = draw(data.title || 'Project questions', left, y+20, width, {size:25,strong:true})+12;
    y = draw('Prepared for ' + data.client, left, y, width, {color:palette.muted})+26;
    for (const [i,question] of data.clientQuestions.split(/\r?\n/).filter(line=>line.trim()).entries()) {
      const height = measure(question,width-38,11,true) + 70;
      if (y + height > bottom) continueAt('Client questions');
      label(String(i+1).padStart(2,'0'),left,y,30);
      y = draw(question,left+38,y,width-38,{size:11,strong:true}) + 25;
      rule(y,left+38); rule(y+20,left+38); y += 40;
    }
    return doc;
  }
  label('Proposal', left, y, 330);
  const title = data.title || 'Project quotation';
  const heroBottom = draw(title, left, y + 22, 320, {size: 31, strong: true});
  const facts = [
    ['Quote', number],
    ['Date', Number.isNaN(dateValue.getTime()) ? '—' : dateFormat.format(dateValue)],
    ['First look', data.firstLook],
    ['Client', [data.client, data.address].filter(Boolean).join('\n')],
  ];
  let factTop = y + 3;
  const factX = right - 148;
  for (const [key, value] of facts) {
    if (!value) continue;
    label(key, factX, factTop, 148);
    factTop = draw(value, factX, factTop + 14, 148, {size: 9, color: palette.muted}) + 15;
  }
  y = Math.max(factTop, heroBottom + 14, 264) + 22;
  const total = totals(data);
  function sectionText(heading, content) {
    if (!content) return;
    if (y+78>bottom) continueAt(heading);
    else y=label(heading,left,y,width)+10;
    for (const paragraph of content.split(/\r?\n/)) {
      let rest = paragraph.trim();
      while (rest) {
        if (y+20>bottom) continueAt(heading);
        let length = Math.min(rest.length, 140);
        while (length > 1 && doc.font(regular).fontSize(10).widthOfString(rest.slice(0,length)) > width - 4) length--;
        const boundary = rest.lastIndexOf(' ',length);
        if (length < rest.length && boundary > 0) length = boundary;
        y = draw(rest.slice(0,length),left,y,width,{color:palette.muted}) + 3;
        rest = rest.slice(length).trimStart();
      }
    }
    y+=16;
  }
  sectionText('Project goal',data.objective);
  if (data.objective || data.team || data.milestones) {
    if (y+100>bottom) continueAt('Work and pricing');
    else y=draw('Work and pricing',left,y,width,{strong:true,size:18})+14;
  }
  for (const [index, item] of data.items.entries()) {
    const titleWidth = width - 190;
    const itemInfo = [item.scope, item.quantity === 1 && item.billing !== 'monthly' && item.scope ? '' : item.quantity + ' × ' + money(item.rate * 100) + (item.billing === 'monthly' ? ' per month' : '')]
      .filter(Boolean).join('\n');
    const heading = measure(item.description.toUpperCase(), titleWidth, 10, true);
    const height = heading + measure(itemInfo, width - 42, 9) + 24;
    if (y + height > bottom) continueAt('Scope and pricing');
    if (index) rule(y - 8, left + 36);
    label(String(index + 1).padStart(2, '0'), left, y, 29);
    draw(item.description.toUpperCase(), left + 36, y, titleWidth, {strong: true});
    draw(money(total.lines[index]), right - 143, y, 143, {strong: true, align: 'right'});
    draw(itemInfo, left + 36, y + heading + 6, width - 42, {size: 9, color: palette.muted});
    y += height;
  }

  if (y + (total.monthly ? 134 : 86) > bottom) continueAt('Pricing summary');
  y += 8;
  const summaryX = right - 245;
  rule(y, summaryX, right, palette.gold);
  y += 10;
  function totalLine(labelText, value, emphasized = false) {
    label(labelText, summaryX, y + (emphasized ? 5 : 1), 112);
    draw(money(value), summaryX + 108, y, 137, {size: emphasized ? 15 : 10, strong: emphasized, align: 'right'});
    y += emphasized ? 26 : 17;
  }
  const deliveryY = y;
  if (data.delivery) {
    label('Delivery window', left, y, 235);
    draw(data.delivery, left, y + 15, 225, {strong: true});
  }
  if (total.tax) totalLine('Subtotal', total.subtotal);
  if (total.tax) totalLine((currency === 'INR' ? 'GST' : 'Tax') + ' ' + data.gst + '%', total.tax);
  totalLine(total.monthly ? 'One-time total' : 'Total', total.total, true);
  if (total.monthly) {
    if (total.monthly.tax) totalLine('Monthly subtotal', total.monthly.subtotal);
    if (total.monthly.tax) totalLine('Monthly tax', total.monthly.tax);
    totalLine('Monthly total', total.monthly.total, true);
  }

  if (data.delivery) y = Math.max(y, deliveryY + measure(data.delivery,225,10,true) + 20);
  const plan = paymentPlan(data);
  if (plan.length) {
    y += 20;
    if (y + 100 > bottom) continueAt('Payment schedule');
    else y = draw('Payment schedule',left,y,width,{strong:true,size:18})+14;
    for (const row of plan) {
      const height = Math.max(32, measure(row.label,width-200,10) + 16);
      if (y + height > bottom) continueAt('Payment schedule');
      rule(y);
      draw(row.label,left,y+8,width-200);
      draw(row.percent + '%',right-194,y+8,48,{align:'right',color:palette.muted});
      draw(money(row.value),right-140,y+8,140,{strong:true,align:'right'});
      y+=height;
    }
  }
  const termsTop = Math.max(y + 26, data.delivery ? deliveryY + measure(data.delivery,225,10,true) + 27 : 0);
  y = termsTop;
  const drawTerms = () => {
    rule(y);
    y = draw('Project terms', left, y + 16, width, {size: 18, strong: true}) + 18;
  };
  const sections = [
    ['Deliverables',data.deliverables],
    ['Team',data.team],
    ['Technology',data.technology],
    ['Running costs',data.runningCosts],
    ['Support',data.support],
    ['Assumptions', data.assumptions],
    ['Exclusions', data.exclusions],
    ['Payment terms', data.payment],
    ['Validity', data.validity],
    ['Notes', data.notes],
  ];
  const space = sections.reduce((sum, [,content]) => content ? sum + Math.max(58, measure(content, width-147,10) + 29) + 13 : sum, 0);
  if (space && y + Math.min(space + 140, 320) > bottom) startPage();
  if (space) drawTerms();
  for (const [heading, content] of sections) {
    if (!content) continue;
    const bodyX = left + 132;
    const bodyWidth = right - bodyX - 15;
    const height = Math.max(58, measure(content, bodyWidth, 10) + 29);
    if (height > bottom - 180) {
      sectionText(heading,content);
      continue;
    }
    if (y + height > bottom) continueAt('Project terms');
    doc.roundedRect(left, y, width, height, 9).fill(palette.card);
    label(heading, left + 14, y + 14, 110);
    draw(content, bodyX, y + 14, bodyWidth, {color: palette.muted});
    y += height + 13;
  }

  if (y + 74 > bottom) continueAt('Acceptance');
  y = Math.max(y + 14, bottom - 67);
  label('Acceptance', left, y, width);
  const gap = 64;
  const signatureWidth = (width - gap) / 2;
  rule(y + 30, left, left + signatureWidth);
  rule(y + 30, right - signatureWidth, right);
  draw('Client name / signature', left, y + 39, signatureWidth, {size: 8, color: palette.muted});
  draw('P3Q authorized signature', right - signatureWidth, y + 39, signatureWidth, {size: 8, color: palette.muted});
  return doc;
}
