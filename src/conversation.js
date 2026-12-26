import {applyPatch, missing, paymentPlan, totals} from './quote.js';
import {regionMatches} from './knowledge-chat.js';
import {salesTurn, proposalNotes} from './assistant.js';

const priceWords = /\b(?:price|quote|quotation|estimate|cost|charge|total|overall|project fee|fixed fee|make it)\b/i;
const revisionWords = /\b(?:change|adjust|reduce|increase|update|include|add|remove|drop|replace|edit|revise|exclude|keep|set|instead|make|agree|agreed|offer|ask for|support|warranty)\b/i;
const confidential = /\b(?:margin|internal floor|floor price|negotiation target|private pricing|minimum price|manual review below)\b/i;
const literal = value => typeof value === 'string' && value.trim() ? value.trim() : '';
const format = (minor, currency) => new Intl.NumberFormat('en-IN',{style:'currency',currency,maximumFractionDigits:2}).format(minor/100);

export function isConversation(message, current) {
  if (confidential.test(message) || /^\s*(?:add|append)\s+\d+(?:\.\d+)?\s+\S+-\d+/i.test(message)) return false;
  if (current.knowledge?.dialogue) return true;
  if (/^(?:what|which|how much|show|compare|tell me the price|list)\b/i.test(message.trim()) &&
      !/\b(?:build|need|want|make|develop|create|revamp)\b/i.test(message)) return false;
  return Boolean(current.knowledge?.master || current.knowledge?.sales ||
    /\b(?:want|need|quote|proposal|quotation|require|build|develop|make|create|revamp|redesign|estimate|website|app|software|shopify|chatbot|project|crm|erp|automation|hi|hello)\b/i.test(message));
}

function amounts(text) {
  const matches = [...text.matchAll(/(?:₹|\b(?:rs\.?|inr|usd|eur|gbp|aed)\s*)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(k|lakh[s]?|thousand|million)?\b/gi)];
  return matches.map(match => Math.round(Number(match[1].replaceAll(',','')) *
    ({k:1000,thousand:1000,lakh:100000,lakhs:100000,million:1000000}[match[2]?.toLowerCase()] || 1) * 100));
}

export function projectAmount(message, lastField) {
  if (/\b(?:budget only|not the price|what if|how much|would it|can we afford)\b/i.test(message)) return;
  for (const sentence of message.split(/(?:[!?;\n]|\.(?=\s|$)(?<!\bRs\.))/i)) {
    if (/\b(?:monthly|per month|recurring|annual|per year|budget|discount|advance|per hour)\b/i.test(sentence)) continue;
    if (!(priceWords.test(sentence) && /\b(?:make|quote|quotation of|agreed|fixed|set|offer|overall|change|revise|reduce|increase|total is|price is|charge|quotation is|quote is)\b/i.test(sentence)) && lastField !== 'fee') continue;
    const values = amounts(sentence);
    if (values.length === 1 && values[0] > 0 && values[0] <= 100000000 &&
      (/(?:₹|\b(?:INR|Rs\.?|USD|GBP|EUR|AED|rupees)\b|\d\s*(?:k|lakh|thousand)\b)/i.test(sentence) || lastField === 'fee' || values[0] >= 100000)) return values[0];
  }
}

function schedule(message) {
  const percentages = [...message.matchAll(/(\d{1,3}(?:\.\d{1,2})?)\s*%/g)];
  if (percentages.length < 2 || !/\b(?:payment|advance|handover|pay|deposit|milestones?)\b/i.test(message)) return;
  return percentages.map(part => Number(part[1]));
}

function allocate(phases, amount) {
  const sum = phases.reduce((n,p)=>n+p.weight,0);
  let accumulated=0, paid=0;
  return phases.map(phase => {
    accumulated+=phase.weight;
    const next = Math.round(amount * accumulated / sum);
    const rate = (next-paid)/100;
    paid=next;
    return {description:phase.name,scope:phase.scope,quantity:1,rate};
  });
}

function explicitBreakdown(message, target) {
  if (!target) return;
  const rows=[];
  const pattern=/(?:^|[;\n]|\s{2,})([\p{L}][\p{L} &/–-]{2,85}?)\s*(?::|=|—|–|\bcosts?\b|\bis\b)\s*(?:₹|INR\s*|Rs\.?\s*)(\d[\d,]*(?:\.\d{1,2})?)(k)?\b/giu;
  for (const match of message.matchAll(pattern)) {
    const rate=Number(match[2].replaceAll(',',''))*(match[3]?1000:1);
    if (rate>0 && rate<=1000000 && !/^(?:total|overall|quotation|project price)$/i.test(match[1].trim()))
      rows.push({description:match[1].trim(),quantity:1,rate});
  }
  if (rows.length>=2 && rows.reduce((sum,row)=>sum+Math.round(row.rate*100),0)===target) return rows;
}

export async function salesConversation(message, book, current, history, env) {
  const prior = current.knowledge?.dialogue || {};
  const answers = {...current.knowledge?.sales?.answers};
  const previous = prior.asked;
  const countries = book ? regionMatches(message, book.regions) : [];
  const route = countries.length === 1 ? countries[0] : !countries.length && book?.regions.find(row=>row.name===current.knowledge?.country);
  const fee = projectAmount(message,previous);
  const shares = schedule(message);
  const input = {message, previousQuestion:prior.question, latestDraft:{...current,knowledge:undefined},
    remembered:prior.facts, avoidQuestions:prior.questions || [], answers, country:route?.name, explicitFee:fee === undefined ? undefined : fee/100,
    paymentPercentages:shares, conversation:history.slice(-18).map(({role,text})=>({role,text:text.slice(0,1200)})),
    catalog:book?.services.map(({code,name})=>[code,name]) || []};
  let response = await salesTurn(input,env);
  const normalizedQuestion = q => String(q || '').toLowerCase().replace(/[^a-z0-9 ]/g,'').trim();
  if (response?.value?.question && normalizedQuestion(response.value.question) === normalizedQuestion(prior.question)) {
    const retry=await salesTurn({...input,avoidQuestion:prior.question, instruction:'Ask a different useful question or finish if enough information is available.'},env);
    if (retry) response=retry;
  }
  if (!response) {
    return {data:current, model:'local',questionSource:'none',sources:[],
      text:'Nemotron could not read this reply. Your quote is unchanged. Please send the message again.'};
  }
  const turn=response.value;
  const patch={};
  const warning=[];
  const client=literal(turn.client);
  if (client && message.toLowerCase().includes(client.toLowerCase()) && (!current.client || /\b(?:rename|company|client name|change client)\b/i.test(message))) patch.client=client.slice(0,160);
  const named=message.match(/\b(?:client|company)(?:\s+name)?\s*(?:is|:|=)\s*([^,;.!?\n]{2,100})/i);
  if (named && !/^(?:pending|unknown|not shared)$/i.test(named[1].trim())) patch.client=named[1].trim();
  if (previous==='client' && !patch.client && /^[\p{L}\p{N}_ .&-]{2,100}$/u.test(message.trim()) && !/^(?:skip|later|not sure)$/i.test(message.trim())) patch.client=message.trim();
  const pair=message.match(/^(.{1,100}?)\s+is the client name and the company name is\s+([^,;\n]{1,160})$/i);
  if (pair) {answers.contactName=pair[1].trim();patch.client=pair[2].trim();}
  const contactEmail=message.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)?.[0];
  const phone=message.match(/\b(?:phone|mobile|contact number)\s*(?:is|:)?\s*(\+?\d[\d -]{7,17}\d)/i)?.[1];
  if (phone) answers.contactPhone=phone;
  if (contactEmail) answers.contactEmail=contactEmail;
  if (literal(turn.contactName) && message.includes(turn.contactName)) answers.contactName=turn.contactName.slice(0,100);
  if (previous && !message.includes('?') && ['budget','contact','scope','users','timeline'].includes(previous)) {
    const answer = /^(skip|later|not sure|not shared|no idea)[.! ]*$/i.test(message) ? 'Not shared' : message.slice(0,500);
    if (previous==='scope') answers.scope = [answers.scope,answer].filter(Boolean).join(' | ').slice(-500);
    else answers[previous]=answer;
  }
  if (route) answers.country=route.name;
  if (patch.client) answers.client=patch.client;
  const keys=['title','objective','deliverables','assumptions','exclusions','team','technology','support','runningCosts','clientQuestions','firstLook','delivery','payment','validity'];
  for (const key of keys) {
    const value=literal(turn.changes?.[key]);
    if (!value || value.length > (key==='title'?100:['firstLook','delivery','payment','validity'].includes(key)?240:1200)) continue;
    if (/[₹$%]|\b(?:INR|USD|GST|tax)\b/i.test(value)) continue;
    if (['payment','validity','firstLook','delivery','support'].includes(key) &&
      !value.match(/\d+(?:[.,]\d+)?/g)?.every(n=>message.includes(n)) && /\d/.test(value)) continue;
    if (current[key] && !revisionWords.test(message) && !turn.revised?.includes?.(key)) continue;
    patch[key]=value;
  }
  const blocked=new Set(prior.omit || []);
  const omit = (key,pattern) => {
    if (pattern.test(message)) {patch[key]='';blocked.add(key);}
    else if (blocked.has(key) && !(patch[key] && revisionWords.test(message))) delete patch[key];
    else if (patch[key]) blocked.delete(key);
  };
  omit('validity',/\b(?:no|without|remove|omit|drop|delete|do not (?:add|include|mention|write)|don.t (?:add|include|mention|write))\b[^.!?\n]{0,48}\bvalidity\b/i);
  omit('delivery',/\b(?:no|without|remove|omit|drop|delete|do not (?:add|give|write|include|mention)|don.t (?:add|give|write|include|mention))\b[^.!?\n]{0,30}\b(?:timeline|delivery date|delivery window|deadline)\b/i);
  const when=message.match(/\b(?:approx(?:imately)?|about|around|roughly)\s*(?:in )?(\d+\s+(?:days?|months?|weeks?))\b/i);
  if (when && !blocked.has('delivery')) patch.delivery='About '+when[1]+' (flexible)';
  if (patch.delivery || patch.firstLook) answers.timeline=patch.delivery || patch.firstLook;
  if (turn.changes?.support && /\b\d+\s*months?\b/i.test(message) && /\b(?:service|warranty|bug fix|support)\b/i.test(message)) {
    patch.support=turn.changes.support.slice(0,1200);
  }
  let codes = [...new Set((Array.isArray(turn.codes) ? turn.codes : []).filter(code=>book?.services.some(row=>row.code===code)))].slice(0,10);
  if (!codes.length) codes=prior.codes || current.knowledge?.master?.codes || [];
  const sources=[];
  const prices = codes.map(code=>book?.prices.find(p=>p.code===code && p.region===route?.region && p.currency===route?.currency));
  const catalog = [];
  if (route) sources.push(route.ref);
  for (const price of prices.filter(Boolean)) {
    const service = book.services.find(s=>s.code===price.code);
    sources.push(service.ref,price.ref);
    catalog.push({description:service.name,scope:service.scope,quantity:1,rate:price.price,...(/per month/i.test(price.unit)?{billing:'monthly'}:{})});
  }
  const priorLines = current.items.filter(item=>item.billing!=='monthly');
  const monthly = current.items.filter(item=>item.billing==='monthly');
  const same = prior.signature === JSON.stringify(current.items);
  const target=fee ?? (same ? prior.fixedMinor : undefined);
  const currency=route?.currency || current.currency || 'INR';
  if (countries.length>1 || (current.items.length && currency !== current.currency) ||
      (fee && (/₹|\binr\b|rupees/i.test(message) && currency!=='INR')) || (fee && /\b(?:USD|AED|GBP|EUR)\b/i.test(message) && !message.toUpperCase().includes(currency))) {
    return {data:current, text:'Please confirm one pricing country and currency. I kept the current draft.', model:'nvidia',questionSource:'validation',sources:[]};
  }
  const removing = /\b(?:remove|exclude|without|drop|delete|take out|no longer)\b/i.test(message);
  const changed = !priorLines.length || removing || revisionWords.test(message) || codes.some(c=>!prior.codes?.includes(c));
  if (target && (same || !priorLines.length || fee && /\b(?:replace|reprice|change the total|make (?:the )?overall)\b/i.test(message))) {
    // Keep a fixed project fee intact until the user provides an explicit split.
    const existing = priorLines.map((item,i)=>({description:item.description,scope:item.scope,quantity:1,rate:totals(current).lines[i]/100}));
    const one = {description:patch.title || current.title || 'Project development',quantity:1,rate:target/100};
    if (fee && (!same || !existing.length || target !== prior.fixedMinor)) {
      patch.items=[one, ...monthly];
    } else if (!existing.length) {
      patch.items=[one, ...monthly];
    }
    if (patch.items) patch.currency=currency;
  } else if (route && route.region!=='INTL' && !['Saudi Arabia','Qatar','New Zealand'].includes(route.name) &&
      (!current.items.length || same) && changed && catalog.length && prices.every(Boolean) && !prior.fixedMinor) {
    patch.items=catalog;
    patch.currency=currency;
  }
  const breakdown=explicitBreakdown(message,target);
  if (breakdown) {patch.items=[...breakdown,...monthly];patch.currency=currency;}
  if (shares) {
    if (Math.round(shares.reduce((a,b)=>a+b,0)*100)!==10000 || shares.some(n=>n<=0)) {
      return {data:current,text:'Those payment shares must add up to 100%. Please check them.',model:'nvidia',questionSource:'validation',sources:[]};
    }
    const names=Array.isArray(turn.paymentSteps) ? turn.paymentSteps : [];
    patch.milestones=shares.map((n,i)=>(literal(names[i]) || 'Payment '+(i+1)).replace(/\d+(?:\.\d+)?\s*%/g,'').replace(/[:|\n]/g,' ').trim().slice(0,80)+': '+n+'%').join('\n');
    patch.payment='';
  } else if (current.milestones) delete patch.payment;
  if (turn.remove && Array.isArray(turn.remove)) {
    for (const key of turn.remove) if (keys.includes(key) && revisionWords.test(message) && !patch[key]) patch[key]='';
  }
  // Draft the proposal from the whole conversation when a fee is set or scope is revised.
  const wantsDocument=/\b(?:finish|final|generate|prepare|complete|pdf|quotation)\b/i.test(message);
  const scopeRevision=/\b(?:remove|exclude|drop|delete|take out|no longer|include|add)\b/i.test(message);
  if ((fee || (target && (!current.objective || scopeRevision)) || (turn.field==='done' && wantsDocument)) &&
      (patch.client || current.client) && (patch.items || current.items.length)) {
    const notes=await proposalNotes({...current,...patch}, [...history,{role:'user',text:message}],env);
    if (notes) for (const [key,value] of Object.entries(notes.value || notes)) {
      if (typeof value==='string' && (!current[key] || scopeRevision) && !patch[key]) patch[key]=value;
    }
    if (patch.title && patch.items?.length===1 && patch.items[0].description==='Project development') {
      patch.items[0].description=patch.title.slice(0,240);
    }
  }
  const data=applyPatch(current,patch);
  if (fee && totals(data).total !== fee) warning.push('I could not match that amount to the work. The previous price is still in the draft.');
  const due=paymentPlan(data);
  const pending=missing(data).filter(name=>!(blocked.has('delivery') && name==='delivery terms'));
  const known={client:data.client,country:route?.name,timeline:blocked.has('delivery') || data.delivery || data.firstLook || answers.timeline,
    contact:answers.contactEmail || answers.contactPhone || answers.contact, budget:answers.budget,terms:data.payment || data.milestones};
  let field=turn.field, question=turn.question;
  // A model can label a question incorrectly. Check the wording against saved facts too.
  if (/\b(?:client|company|business)(?:'s)?\s+name\b|\bname of (?:the )?(?:client|company|business)\b/i.test(question || '')) field='client';
  else if (/\b(?:which|what) country\b|\bcountry (?:is|are|will)\b/i.test(question || '')) field='country';
  else if (/\bpayment terms\b/i.test(question || '')) field='terms';
  if (field!=='done' && known[field]) {
    const next=[['client','What is the client company name?'],['country','Which country is the project for?'],
      ['timeline','When would the client like to see the first version?'],['terms','How would the client like to pay?']]
      .find(([key])=>!known[key] && key!==previous);
    if (next) [field,question]=next;
    else {field='done';question='';}
  }
  if (/\b(?:generate|finish|finalize|finalise|prepare)\b[^.!?]*\b(?:quote|quotation|proposal|pdf|draft)\b/i.test(message) && !pending.length) {field='done';question='';}
  const askedQuestions=prior.questions || [];
  if (field!=='done' && askedQuestions.some(q=>normalizedQuestion(q)===normalizedQuestion(question))) {
    const next=[['client','What is the client company name?'],['country','Which country is the project for?'],
      ['timeline','When would the client like to see the first version?'],['terms','How would the client like to pay?']]
      .find(([key,q])=>!known[key] && !askedQuestions.some(old=>normalizedQuestion(old)===normalizedQuestion(q)));
    if (next) [field,question]=next;
    else {field='done';question='';}
  }
  const finished=field==='done' && !pending.length && !warning.length;
  if (field==='done' && pending.length) {
    const next=[['client','client','What is the client company name?'],['delivery','timeline','When would the client like to see the first version?'],['payment','terms','How would the client like to pay?'],['line items','scope','What work should be included in the quote?']]
      .find(([label])=>pending.some(p=>p===label || (label==='client' && p==='client name') || (label==='payment' && p==='payment terms') || (label==='delivery' && p==='delivery terms')));
    if(next) {field=next[1];question=next[2];}
  }
  const finalQuestion=finished?'':question;
  const stage=!data.client?'New lead':finished?'Quote ready':'Qualifying';
  const sales={brief:current.knowledge?.sales?.brief || message.slice(0,500),answers,asked:finished?'':field,stage,question:finalQuestion};
  const dialogue={codes,questions:[...askedQuestions,...(finalQuestion?[finalQuestion]:[])].slice(-12),omit:[...blocked],facts:turn.facts || prior.facts,asked:sales.asked,question:finalQuestion,
    ...(patch.items?{signature:JSON.stringify(data.items)}:prior.signature?{signature:prior.signature}:{}),
    ...(target ? {fixedMinor:target} : {})};
  data.knowledge={...data.knowledge,sales,dialogue,country:route?.name || '',region:route?.region || '',serviceCodes:codes};
  const total=totals(data);
  const lines=[];
  if (turn.summary) lines.push(turn.summary);
  if (data.items.length && (finished || JSON.stringify(data.items)!==JSON.stringify(current.items) || /\b(?:price|cost|total|how much|quote)\b/i.test(message))) {
    lines.push(...data.items.map((item,i)=>item.description+' · '+format(total.lines[i],currency)+(item.billing==='monthly'?' per month':'')));
    lines.push((target?'Project price':'Starting estimate')+' · '+format(total.total,currency));
    if (total.monthly) lines.push('Monthly · '+format(total.monthly.total,currency));
    if (due.length) lines.push(...due.map(part=>part.label+' ('+part.percent+'%) · '+format(part.value,currency)));
  }
  if (warning.length) lines.push(...warning);
  if (finalQuestion) lines.push(finalQuestion);
  else if (pending.length) lines.push('Still needed: '+pending.join(', ')+'.');
  else lines.push('The draft is ready for review.');
  return {data, text:lines.join('\n\n'),model:'nvidia',questionSource:finalQuestion?'nvidia':'none',
    sources:target?[]:[...new Set(sources.filter(Boolean))]};
}

