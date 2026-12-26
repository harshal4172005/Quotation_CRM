import {maxRateRows, rateFields} from './rate-fields.js';

const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const state = {user: null, quotes: [], quote: null, view: 'quotes', pane: 'chat', menu: false, query: '', busy: false, access: [], activity: [], reviews: [], users: [], leads: [], lead: null, leadEvents: [], regions: []};
const viewPaths = {quotes: '/quotation', leads: '/leads', admin: '/admin', workbook: '/admin/workbook', permissions: '/permissions', activity: '/activity'};
const workbook = {data: null, dirty: false, source: null, sheet: '', preview: null, knowledge: null,
  pricing: null, priceDirty: false, priceTab: 'prices', priceQuery: '', market: '', pricePage: 0};
let signIn = null;
const names = {pdf: 'PDF download', screenshot: 'Screenshot permission', recording: 'Recording permission'};
const money = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR', maximumFractionDigits: 2});
const termLabels = {objective:'Project goal', firstLook:'First look',team:'Project team',technology:'Technology',support:'Support',runningCosts:'Running costs',clientQuestions:'Questions for the client',delivery: 'Delivery', validity: 'Validity', payment: 'Payment', deliverables: 'Deliverables', assumptions: 'Assumptions', exclusions: 'Exclusions', notes: 'Notes'};
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[character]);
const initials = name => name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
const status = value => '<span class="status ' + escape(value.toLowerCase().replaceAll(' ', '-')) + '">' + escape(value) + '</span>';
const date = value => {
  const time = typeof value === 'number' ? value : Date.parse(String(value).replace(' ', 'T') + 'Z');
  return new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}).format(time);
};
let toastTimer;
let listRequest = 0;
let creatingQuote = null;

function toast(message) {
  notice.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notice.textContent = ''; }, 5800);
}

async function api(url, {method = 'GET', data, raw, headers = {}} = {}) {
  const options = {method, headers};
  if (data !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(data);
  }
  if (raw) options.body = raw;
  const response = await fetch('/api' + url, options);
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'The request failed.'), {status: response.status});
  return result;
}

function auth() {
  const admin = location.pathname.startsWith('/admin');
  const mode = new URLSearchParams(location.search).get('mode');
  const setup = admin && mode === 'setup';
  const role = admin ? 'admin' : 'employee';
  const verifying = !setup && signIn?.role === role;
  const title = setup ? 'Set up administrator' : admin ? 'Administrator sign in' : 'Employee sign in';
  const body = setup ?
    '<label>Name<input name="name" autocomplete="name" required maxlength="100"></label><label>Email<input name="email" type="email" autocomplete="username" required maxlength="254"></label>' +
    '<label>Setup code<input name="token" autocomplete="off" required maxlength="100"></label>' +
    '<label>Password<input name="password" type="password" autocomplete="new-password" minlength="14" maxlength="128" required></label><button class="primary">Create password</button>' :
    verifying ?
      '<label>Verification code<input name="code" maxlength="6" pattern="[0-9]{6}" inputmode="numeric" autocomplete="one-time-code" required></label>' +
      '<button class="primary">Verify and sign in</button><div class="controls"><button type="button" data-auth="resend">Resend code</button>' +
      '<button type="button" data-auth="change">Change email</button></div>' :
      '<label>Work email<input name="email" type="email" autocomplete="username" required maxlength="254"></label><button class="primary">Email me a code</button>';
  app.innerHTML = '<main class="auth"><section class="auth-card">' + brand() +
    '<div><h1>' + title + '</h1><p>' + (verifying ? 'If ' + escape(signIn.email) + ' is enabled for this portal, check your inbox and Spam for “P3Q Operations sign-in code”.' :
      setup ? 'Set up the first P3Q administrator.' : 'Enter your work email to receive a one-time sign-in code.') + '</p></div>' +
    '<form id="auth-form" data-role="' + role + '" data-action="' + (setup ? 'setup' : verifying ? 'verify' : 'request') + '">' + body + '</form>' +
    '<div class="auth-links">' + (admin ? '<a href="/login">Employee sign in</a>' : '<a href="/admin">Administrator sign in</a>') +
    '</div></section></main>';
}

function brand() {
  return '<span class="brand"><img class="brand-image" src="/p3q-mark.svg" alt="P3Q"><small>Operations</small></span>';
}

function paperBrand() {
  return '<img class="paper-watermark" src="/p3q-mark.svg" alt="" aria-hidden="true">' +
    '<span class="paper-brand"><img src="/p3q-mark.svg" alt="P3Q"></span>';
}

function footer() {
  const ticker = 'Where idea meets innovation ✦ Build your ideas ✦ Product design · engineering · motion ✦ ';
  return '<footer class="studio-footer"><div class="ticker" aria-hidden="true"><div><span>' + ticker + '</span><span>' + ticker +
    '</span></div></div><div class="footer-links"><span>© 2026 P3Q</span><a href="mailto:connect@p3q.in">connect@p3q.in</a>' +
    '<a href="tel:+919173676680">+91 9173676680</a><button data-action="top">Back to top ↑</button></div></footer>';
}

function navItem(view, glyph, label, count = 0) {
  return '<button data-view="' + view + '" title="' + label + '" aria-label="' + label + '" class="' + (state.view === view ? 'selected' : '') +
    '"><span class="nav-icon" aria-hidden="true">' + glyph + '</span><span class="nav-label">' + label + '</span>' +
    (count ? '<span class="unread">' + count + '</span>' : '') + '</button>';
}

function render() {
  if (!state.user) return auth();
  const {user} = state;
  const admin = user.role === 'admin';
  const pending = state.access.filter(row => row.status === 'Pending').length;
  const titles = {quotes: 'Quotation studio', leads: 'Lead register.', permissions: 'Access desk.', activity: 'Activity log.', admin: 'Admin desk.', workbook: 'Pricing library.'};
  const subtitles = {quotes: 'Talk through the scope. Build the quote as you go.', leads: 'One client, every conversation. Keep the details together.', permissions: 'Review requests and active permissions.', activity: 'A record of workspace activity.', admin: 'Review quotes and manage accounts.', workbook: 'Maintain the rates and knowledge behind your quotes.'};
  app.innerHTML = '<div class="shell" data-view="' + state.view + '" data-menu="' + (state.menu ? 'open' : 'closed') + '"><header class="studio-nav"><a class="brand-link" href="/quotation">' + brand() + '</a>' +
    '<button class="mobile-menu" data-action="menu" aria-expanded="' + state.menu + '">Menu ' + (state.menu ? '×' : '☰') + '</button><div class="nav-group">' +
    '<details class="main-menu"><summary aria-label="Menu">&#9776; Menu</summary><nav class="nav" aria-label="Main">' + navItem('quotes', '▤', 'Quotations') + (admin ? navItem('leads', '◎', 'Leads') : '') + navItem('permissions', '◈', 'Permissions', admin ? pending : 0) +
    navItem('activity', '↝', 'Activity') + (admin ? navItem('admin', '⚙', 'Admin', state.reviews.length) : '') + '</nav></details>' +
    '<div class="profile"><span>' + escape(user.name) + '</span><button data-action="logout">Sign out ↗</button></div></div></header>' +
    '<main class="main"><header class="topbar"><div class="heading"><span class="eyebrow">P3Q · ' +
    (state.view === 'quotes' ? 'Sales' : 'Operations / ' + state.view) + '</span><h1>' + titles[state.view] + '</h1><p>' + subtitles[state.view] +
    '</p></div>' + '</header>' +
    (state.view === 'quotes' ? workspace() : state.view === 'leads' ? leadPage() : state.view === 'permissions' ? permissions() : state.view === 'activity' ? activity() : state.view === 'workbook' ? rateWorkbookPage() : administration()) +
    '</main>' + footer() + '</div><dialog id="dialog"></dialog>';
  if (state.view === 'leads') filterClients();
  const thread = document.querySelector('.thread');
  if (thread) thread.scrollTop = thread.scrollHeight;
}

function panel(title, body, extra = '') {
  return '<section class="panel"><header class="panel-head"><h2>' + title + '</h2>' + extra + '</header><div class="panel-body">' + body + '</div></section>';
}

function workspace() {
  const quote = state.quote;
  const history = '<aside class="chat-index"><header><span class="eyebrow">Workspace</span><h2>Conversations</h2></header>' +
    '<button class="primary new-chat" data-action="new">＋ New quotation</button><div class="panel-body">' +
    '<label><span>Search quotations</span><input id="search" type="search" placeholder="Search chats, clients or quotes" value="' + escape(state.query) + '"></label><div class="history-list" id="history-list">' +
    historyRows() + '</div></div></aside>';
  const country = quote?.data.knowledge?.country || '';
  const region = '<div class="region-bar"><div><span class="index-num">01</span><span class="eyebrow">Market / currency</span></div>' +
    '<label class="region-picker"><span class="sr-only">Project country</span><select id="region-select" ' +
    (creatingQuote || quote && !editable(quote) ? 'disabled' : '') + '><option value="">Choose a country</option>' +
    state.regions.map(item => '<option value="' + escape(item.name) + '" ' + (country === item.name ? 'selected' : '') + '>' +
      escape(item.name + ' / ' + item.currency) + '</option>').join('') + '</select></label>' +
    '<span class="region-note">Published regional rates</span></div>';
  const panels = [['history', 'History'], ['chat', 'Assistant'], ['preview', 'Preview']].map(([id, label]) =>
    '<button class="pane-' + id + '" data-pane="' + id + '" aria-pressed="' + (state.pane === id) + '">' + label + '</button>').join('');
  return '<nav class="switcher" aria-label="Quotation views">' + panels + '</nav><div class="workspace studio-workspace" data-pane="' +
    state.pane + '" data-preview="' + (state.previewOpen === false ? 'closed' : 'open') + '">' + history +
    '<div class="chat-column">' + region + thread(quote) + '</div>' + preview(quote) + '</div>';
}

function historyRows() {
  if (!state.quotes.length) return '<p class="empty">' + (state.query ? 'No matching quotations.' : 'New quotations will appear here.') + '</p>';
  return state.quotes.map(row =>
    '<button class="history-item ' + (state.quote?.id === row.id ? 'current' : '') + '" data-quote="' + escape(row.id) + '"><strong>' + escape(row.number) +
    '</strong><span>' + escape(row.client || 'Untitled quotation') + '</span><span class="history-meta">' + status(row.status) +
    '<span class="small muted">' + date(row.updated) + '</span></span></button>').join('');
}

function editable(quote) {
  return quote && quote.owner === state.user.id && ['Draft', 'Changes requested'].includes(quote.status);
}

function thread(quote) {
  const messages = quote?.messages || [];
  const chat = messages.map(message => {
    const mine = message.role === 'user';
    return '<div class="message' + (mine ? ' mine' : '') + '"><span class="avatar">' + (mine ? escape(initials(state.user.name)) : 'P3Q') +
      '</span><div class="bubble"><p>' + escape(message.text) + '</p>' +
      (message.source ? '<span class="small muted">' + escape({local:'Local extraction', workbook:'Published rate workbook', knowledge:'P3Q pricing knowledge · v' + message.knowledgeVersion, 'quote-master': message.model === 'nvidia' ? 'Nemotron · P3Q pricing' : 'P3Q scope rules · pricing catalog', nvidia:'Nemotron', gemini:'Gemini', xai:'Grok', groq:'Groq'}[message.source]) + '</span>' : '') +
      (message.references?.length ? '<details class="small muted"><summary>Source rows</summary><ul>' +
        message.references.map(reference => '<li>' + escape(reference) + '</li>').join('') + '</ul></details>' : '') +
      '</div></div>';
  }).join('');
  const keys = !quote || editable(quote);
  const suggestions = !quote ? '<div class="controls suggestions"><button data-suggestion="A client needs an online store">Online store →</button>' +
    '<button data-suggestion="A client needs a company website">Company website →</button>' +
    '<button data-suggestion="A client needs a business app">Business app →</button></div>' : '';
  return '<section class="panel chat"><header class="panel-head"><div><span class="eyebrow">02 / Conversation</span><h2>Quotation assistant</h2><span class="small muted">' +
    (quote ? escape(quote.number) + ' · Auto-save on' : 'New conversation') +
    '</span></div><div class="controls"><button class="mobile-new" data-action="new">＋ New quotation</button>' +
    '<button class="quiet" data-action="toggle-preview">Preview ↗</button></div></header>' +
    '<div class="thread" aria-live="polite">' +
    (quote?.original ? '<button class="quiet" data-quote="' + escape(quote.original.id) + '">Open original chat · ' + escape(quote.original.number) + '</button>' : '') +
    (messages.length || quote?.original ? '' : '<div class="message"><span class="avatar">P3</span><div class="bubble"><h3>What does the client need?</h3>' +
    '<p>Share the brief or paste a client message. I’ll build the draft and save the lead.</p></div></div>') + chat +
    (quote?.data.knowledge?.sales ? '<div class="small muted">Lead · ' + escape(quote.data.knowledge.sales.stage) + '</div>' : '') +
    '</div>' + suggestions + (keys ? '<form id="compose" class="compose"><textarea class="message-box" name="message" aria-label="Message" maxlength="10000" placeholder="Ask about scope, pricing or a change…" required></textarea>' +
    '<div class="controls"><button type="button" data-action="attach">＋ Attach</button><input type="file" id="attachment" accept=".xlsx,.txt,.csv" hidden>' +
    (window.SpeechRecognition || window.webkitSpeechRecognition ? '<button type="button" data-action="mic" aria-label="Dictate a message">◉ Dictate</button>' : '') +
    '<button class="primary push send-button" ' + (state.busy || creatingQuote ? 'disabled' : '') + '>' + (state.busy ? 'Calculating…' : 'Send ↗') + '</button></div></form>' :
    '<p class="empty panel-body">The quotation is ' + escape(quote.status.toLowerCase()) + '.</p>') + '</section>';
}

function grant(quote, kind) {
  return state.access.find(row => row.quote_id === quote.id && row.user_id === state.user.id && row.kind === kind &&
    (row.status === 'Pending' || (row.status === 'Approved' && row.expires > Date.now())));
}

function preview(quote) {
  const heading = '<header class="panel-head"><div><span class="eyebrow">03 / Proposal</span><h2>Live quotation</h2></div>' + (quote ? status(quote.status) : '') + '</header>';
  if (!quote) return '<section class="panel preview">' + heading + '<div class="panel-body"><article class="paper">' +
    '<div class="paper-top">' + paperBrand() +
    '<div class="paper-ref"><strong>QUOTATION</strong><br>Draft preview</div></div><h3>Project quotation</h3>' +
    '<p class="empty">Your client, scope and investment will appear here as you build the quote.</p></article></div></section>';
  const {data, totals} = quote;
  const currency = data.currency || 'INR';
  const quoteMoney = currency === 'INR' ? money : new Intl.NumberFormat('en-IN', {style: 'currency', currency, currencyDisplay: 'code'});
  const editableByUser = editable(quote);
  const isAdmin = state.user.role === 'admin';
  const pdf = grant(quote, 'pdf');
  const rows = data.items.map((item, index) => '<tr><td>' + escape(item.description) + (item.scope ? '<br>' + escape(item.scope) : '') + (item.billing === 'monthly' ? '<br>Monthly' : '') + '</td><td>' + item.quantity +
    '</td><td>' + quoteMoney.format(item.rate) + '</td><td>' + quoteMoney.format(totals.lines[index] / 100) + '</td></tr>').join('');
  const recurring = totals.monthly ? (totals.monthly.tax ? '<div><span>Monthly subtotal</span><span>' + quoteMoney.format(totals.monthly.subtotal / 100) +
    '</span></div><div><span>Monthly tax</span><span>' + quoteMoney.format(totals.monthly.tax / 100) +
    '</span></div>' : '') + '<div class="total"><span>Monthly total</span><span>' + quoteMoney.format(totals.monthly.total / 100) + '</span></div>' : '';
  const actions = [
    editableByUser ? '<button data-action="edit">Edit details</button><button class="primary" data-action="submit" ' + (quote.missing.length ? 'disabled title="Complete the missing fields"' : '') + '>Request approval</button>' : '',
    isAdmin && quote.status === 'In review' ? '<button data-action="review-changes">Request changes</button><button class="primary" data-action="review-approve">Approve quotation</button>' : '',
    quote.status === 'Approved' ? (isAdmin || pdf?.status === 'Approved' ?
      '<button class="primary" data-action="pdf">Download PDF</button>' +
      (data.clientQuestions ? '<button data-action="questions-pdf">Client questions PDF</button>' : '') :
      '<button data-request="pdf" ' + (pdf ? 'disabled' : '') + '>' + (pdf ? 'PDF request pending' : 'Request PDF download') + '</button>') : '',
  ].join('');
  return '<section class="panel preview">' + heading + '<div class="panel-body"><div class="controls proposal-tabs"><button data-section="paper" aria-pressed="true">Preview</button><button data-section="terms" aria-pressed="false">Details</button></div><article class="paper" data-watermark="' +
    escape(state.user.email) + ' · ' + escape(quote.number) + '"><div class="paper-top">' + paperBrand() + '<div class="paper-ref"><strong>QUOTATION</strong><br>' +
    escape(quote.number) + '</div></div>' + (data.title ? '<h3>' + escape(data.title) + '</h3>' : '') + '<strong>' + escape(data.client || 'Client pending') + '</strong><p class="paper-address">' + escape(data.address) +
    '</p><table><thead><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="4">Line items pending</td></tr>') + '</tbody></table><div class="totals">' + (totals.tax ? '<div><span>Subtotal</span><span>' +
    quoteMoney.format(totals.subtotal / 100) + '</span></div><div><span>' + (currency === 'INR' ? 'GST ' : 'Tax ') + (data.gst == null ? 'pending' : data.gst + '%') + '</span><span>' +
    quoteMoney.format(totals.tax / 100) + '</span></div>' : '') + '<div class="total"><span>' + (totals.monthly ? 'One-time total' : 'Total') + '</span><span>' + quoteMoney.format(totals.total / 100) +
    '</span></div>' + recurring + '</div></article><dl class="terms">' + Object.entries(termLabels).filter(([key]) =>
      (key === 'delivery' && !data.firstLook) || (key === 'payment' && !data.milestones) || data[key]).map(([key, label]) =>
      '<div><dt class="muted">' + label + '</dt><dd>' + escape(data[key] || (key === 'notes' ? '—' : 'Pending')) + '</dd></div>').join('') +
    '</dl>' + (quote.schedule?.length ? '<h3>Payment schedule</h3><dl class="terms">' +
      quote.schedule.map(row => '<div><dt>' + escape(row.label) + ' · ' + row.percent + '%</dt><dd>' + quoteMoney.format(row.value / 100) + '</dd></div>').join('') + '</dl>' : '') + (quote.review ? '<p class="review-note"><strong>Review note</strong> · ' + escape(quote.review) + '</p>' : '') +
    '<div class="controls">' + actions + '</div><div class="policy"><h3>Access policy</h3><p>Employee PDF downloads require document-specific approval.</p>' +
    '<p>Capture requests record authorization. Device capture is controlled outside the browser.</p><div class="controls">' +
    (quote.owner === state.user.id && !isAdmin ? ['screenshot', 'recording'].map(kind => {
      const permission = grant(quote, kind);
      return '<button class="quiet" data-request="' + kind + '" ' + (permission ? 'disabled' : '') + '>' +
        (permission ? names[kind] + ' · ' + permission.status : 'Request ' + kind) + '</button>';
    }).join('') : '') + '</div></div></div></section>';
}

function permissions() {
  const admin = state.user.role === 'admin';
  const rows = state.access.map(row => {
    const current = row.status === 'Approved' && row.expires <= Date.now() ? 'Expired' : row.status;
    const options = admin && current === 'Pending' ?
      '<button data-access="' + row.id + '" data-decision="deny">Deny</button><button class="primary" data-access="' + row.id + '" data-decision="approve">Approve for 24h</button>' :
      admin && current === 'Approved' ? '<button data-access="' + row.id + '" data-decision="revoke">Revoke</button>' : '';
    return '<div class="list-row"><div><strong>' + escape(names[row.kind]) + '</strong><p class="muted">' + escape(row.number) + ' · ' + escape(row.name) +
      '</p><p>' + escape(row.reason) + '</p>' + (row.note ? '<p class="muted">' + escape(row.note) + '</p>' : '') +
      (current === 'Approved' ? '<p class="muted">Expires ' + date(row.expires) + '</p>' : '') + '</div><div class="controls">' + status(current) + options + '</div></div>';
  }).join('');
  return '<div class="dashboard">' + panel(admin ? 'Access requests' : 'Your access requests',
    '<div class="rows">' + (rows || '<p class="empty">There are no access requests.</p>') + '</div>') + '</div>';
}

function activity() {
  const rows = state.activity.map(row => '<div class="list-row"><div><strong>' + escape(row.event) +
    '</strong><p class="muted">' + escape([row.name, row.number, row.detail].filter(Boolean).join(' · ')) + '</p></div><div class="controls">' +
    (row.attention ? status('Attention') : '') + '<span class="small muted">' + date(row.created) + '</span></div></div>').join('');
  return '<div class="dashboard">' + panel('Recent activity', '<div class="rows">' + (rows || '<p class="empty">Activity will appear here.</p>') + '</div>') + '</div>';
}

function administration() {
  const reviews = state.reviews.map(row => '<div class="list-row"><div><strong>' + escape(row.number) + '</strong><p class="muted">' +
    escape(row.client) + ' · ' + escape(row.name) + '</p></div><button data-quote="' + row.id + '">Review</button></div>').join('');
  const users = state.users.map(user => {
    const role = user.role === 'admin' ? 'Administrator' : 'Employee';
    const accountStatus = !user.active ? ' · Disabled' : !user.activated ? ' · Invitation pending' : '';
    const actions =
      (user.id !== state.user.id ? '<button data-user="' + user.id + '" data-active="' + !user.active + '">' + (user.active ? 'Disable' : 'Enable') + '</button>' : '') +
      (user.id !== state.user.id ? '<button data-remove-user="' + user.id + '">Remove</button>' : '');
    const initials = user.name.trim().split(/\s+/).slice(0,2).map(word => word[0]).join('').toUpperCase();
    const masked = user.email.replace(/^([^@]{1,6})[^@]*@/, '$1•••@');
    return '<tr><td><div class="team-person"><span>' + escape(initials) + '</span><strong>' + escape(user.name) +
      '</strong></div></td><td>' + escape(masked) + '</td><td><span class="team-role">' + role + '</span>' +
      escape(accountStatus) + '</td><td>' + (actions ? '<details class="team-actions"><summary aria-label="Actions for ' +
      escape(user.name) + '">•••</summary><div>' + actions + '</div></details>' : '') + '</td></tr>';
  }).join('');
  return '<div class="desk"><div class="desk-title"><div><h1>Admin desk</h1><p>Manage pricing and accounts.</p></div>' +
    '<button class="primary" data-action="focus-invite">＋ Invite account</button></div>' +
    '<section class="desk-card"><h2>Rate workbook</h2><div class="workbook-center">' +
    '<svg width="48" height="55" viewBox="0 0 48 55" aria-hidden="true"><path d="M4 2H30L44 16V53H4Z M30 2V16H44" fill="none" stroke="currentColor" stroke-width="2"/><path d="M11 25L25 43M25 25L11 43" stroke="#39674d" stroke-width="4"/></svg>' +
    '<p>Upload or maintain your pricing workbook.</p><button class="primary" data-action="open-workbook">Manage workbook</button></div></section>' +
    '<section class="desk-card team-layout"><div class="team-list"><div class="team-head"><h2>Team members</h2><span class="team-role">' +
    state.users.length + (state.users.length === 1 ? ' account' : ' accounts') + '</span>' +
    '<input id="team-filter" type="search" placeholder="Search team members…" aria-label="Search team members"></div>' +
    '<div class="team-scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Actions</th></tr></thead><tbody>' +
    users + '</tbody></table><p hidden id="team-empty">No matching team members.</p></div></div>' +
    '<form id="invite-form"><h3>Invite an account</h3><input aria-label="Full name" placeholder="Full name" name="name" maxlength="100" required>' +
    '<input aria-label="Work email" placeholder="Work email" type="email" name="email" maxlength="254" required>' +
    '<select aria-label="Role" name="role"><option value="employee">Employee</option><option value="admin">Administrator</option></select>' +
    '<button class="primary">Create invitation</button></form></section>' +
    (reviews ? panel('Quotations awaiting review', '<div class="rows">' + reviews + '</div>') : '') + '</div>';
}

function leadPage() {
  const lead = state.lead;
  const admin = state.user.role === 'admin';
  const fields = lead?.data.fields || {};
  const owner = state.leads.find(row => row.id === lead?.id)?.owner_name;
  const list = state.leads.map(item => '<div class="client-entry"><button class="lead-select ' + (lead?.id === item.id ? 'selected' : '') +
    '" data-lead="' + escape(item.id) + '"><strong>' + escape(item.client) + '</strong><span>' +
    escape([item.data.fields['Lead Stage'], item.owner_name].filter(Boolean).join(' · ')) + '</span></button>' +
    '<details class="client-actions"><summary aria-label="Options for ' + escape(item.client) + '">•••</summary>' +
    '<button type="button" data-action="delete-lead" data-target="' + escape(item.id) + '">Permanently delete lead</button></details></div>').join('');
  const sidebar = '<aside class="clients"><button class="primary" data-action="new-lead">＋ New lead</button>' +
    '<input type="search" id="find-lead" aria-label="Search leads" placeholder="Search leads" value="' + escape(state.leadSearch) + '">' +
    '<h2>Clients</h2><div class="client-list">' + list + '</div><p id="no-client" hidden>No matching clients</p>' +
    '<div class="account-name">' + escape(state.user.name) + '</div></aside>';
  const start = '<div class="register">' + sidebar + '<section class="lead-desk">';
  const toolbar = '<div class="register-head"><h2>Lead register</h2>' +
    (admin ? '<a href="/api/leads/export" class="export-link">↓ Export XLSX</a>' : '') + '</div>';
  if (!lead) return start + toolbar + '<p>Choose New lead to add your first client.</p></section></div>';
  const events = state.leadEvents.map(event => '<div class="list-row"><div><strong>' + escape(event.name) +
    ' · ' + escape(event.source) + '</strong><p>' + escape(event.message) + '</p><span class="small muted">' +
    escape(event.created) + '</span></div></div>').join('');
  const keys = [...new Set(['Project','Country','Timeline','Budget','Lead Stage','Next Action', ...Object.keys(fields)])];
  const choices = {'Lead Stage': ['New lead','Qualifying','Quote ready','Quote needs review','Won','Lost'],
    'Next Action': ['Call client','Send quote','Follow up','Schedule meeting','Waiting for reply'],
    Country: state.regions.map(row => row.name)};
  const rows = keys.map(key => {
    const value = fields[key] || '';
    const attrs = ' aria-label="' + escape(key) + '" data-field="' + escape(key) + '" ' + (state.editLead ? '' : 'disabled');
    const control = choices[key] && state.editLead ? '<select' + attrs + '>' +
      [...new Set([value,...choices[key]])].map(option => '<option value="' + escape(option) + '">' + escape(option || 'Not recorded') + '</option>').join('') + '</select>' :
      '<input maxlength="500" placeholder="Not recorded" value="' + escape(value) + '"' + attrs + '>';
    return '<tr><th>' + escape(key) + '</th><td>' + control + '</td></tr>';
  }).join('');
  const contacts = lead.data.contacts.map(contact => {
    const mail = contact.email?.replace(/^(.{1,4})[^@]*@/, '$1•••@');
    const phone = contact.phone ? '••••••' + contact.phone.slice(-4) : '';
    return '<tr>' + [contact.name,contact.role,mail,phone].map(value => '<td>' + escape(value || '—') + '</td>').join('') + '</tr>';
  }).join('');
  const assistant = panel('Lead assistant · ' + lead.client,
    '<p class="muted small">Add facts as you learn them. Name each contact separately. New labels become Excel columns.</p>' +
    '<p><strong>Next question</strong> · ' + escape(state.leadQuestion || '') + '</p>' +
    '<details><summary>Examples</summary><p>Contact: Priya Shah; Email: priya@example.com; Role: Operations</p>' +
    '<p>Project: Online store; Area: Surat; Budget: INR 200000; Timeline: 6 weeks</p></details>' +
    '<form id="lead-chat" class="stack"><label>Message<textarea name="message" maxlength="10000" required ' +
    'placeholder="Record a conversation or answer the next question…"></textarea></label><button class="primary">Save and ask next question</button></form>');
  const sheet = '<form id="lead-fields"><div class="sheet-scroll"><table><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody>' +
    '<tr><th>Company</th><td><input aria-label="Company" disabled value="' + escape(lead.client) + '"></td></tr>' + rows +
    '</tbody></table></div><div class="controls"><button type="button" data-action="extra-field">＋ Add field</button>' +
    '<small>New fields become Excel columns</small></div></form><h2>Contacts</h2><div class="sheet-scroll"><table><thead><tr><th>Name</th><th>Role</th><th>Email</th><th>Phone</th></tr></thead><tbody>' +
    (contacts || '<tr><td colspan="4">No contacts yet.</td></tr>') + '</tbody></table></div>';
  return start + toolbar + '<div class="lead-title"><h1>' + escape(lead.client) + '</h1><span>' +
    escape(fields['Lead Stage'] || 'New lead') + '</span><small>Owner · ' + escape(owner) + '</small>' +
    (state.editLead ? '<button form="lead-fields" class="primary push">Save</button><button data-action="cancel-lead">Cancel</button>' :
      '<button class="push" data-action="edit-lead">✎ Edit</button>') +
    '</div><div class="register-tabs"><button data-action="sheet-tab" aria-pressed="' + !state.historyTab + '">Lead sheet</button>' +
    '<button data-action="events-tab" aria-pressed="' + Boolean(state.historyTab) + '">Conversation history</button></div>' +
    (state.historyTab ? assistant + '<div class="rows">' + (events || '<p>No conversations yet.</p>') + '</div>' : sheet) + '</section></div>';
}

function filterClients() {
  const term = (state.leadSearch || '').trim().toLowerCase();
  let visible = 0;
  for (const button of document.querySelectorAll('.client-list .client-entry')) {
    button.hidden = !button.textContent.toLowerCase().includes(term);
    if (!button.hidden) visible++;
  }
  const empty = document.querySelector('#no-client');
  if (empty) empty.hidden = visible > 0;
}

async function saveLeadFields(fields) {
  const lead = state.lead;
  await api('/leads/' + lead.id, {method:'PATCH', data:{fields, revision:lead.revision}});
  state.editLead = false;
  await loadLeads();
  render();
  toast('Lead saved.');
}

async function openLead(id) {
  const result = await api('/leads/' + id + '/detail');
  Object.assign(state, {lead: result.lead, leadQuestion: result.question, leadEvents: result.events});
}

async function loadLeads() {
  state.leads = await api('/leads');
  const id = state.leads.find(lead => lead.id === state.lead?.id)?.id || state.leads[0]?.id;
  if (id) await openLead(id);
  else Object.assign(state, {lead: null, leadEvents: [], leadQuestion: ''});
}

function rateWorkbookPage() {
  const {data, source, sheet, preview, dirty} = workbook;
  const label = data.publishedCount ? data.publishedCount + ' published rows · Version ' + data.publishedVersion : 'No published rates';
  const rowHtml = data.rows.map((row, index) => '<tr><th scope="row">' + (index + 1) + '</th>' + rateFields.map(field =>
    '<td><input data-rate-row="' + index + '" data-field="' + field.key + '" aria-label="' + field.label + ', row ' + (index + 1) + '" value="' +
    escape(row[field.key]) + '" ' + (field.key === 'rate' ? 'type="number" min="0" max="1000000" step=".01"' : 'maxlength="' + field.limit + '"') + '></td>'
  ).join('') + '<td><button data-rate-remove="' + index + '" aria-label="Remove rate row ' + (index + 1) + '">×</button></td></tr>').join('');
  const editor = '<div class="stack"><p class="muted small">Create one row per service or package. Include features and integrations in Description. Enter the rate in INR per unit.</p>' +
    '<details class="rate-example"><summary>Example · Website package</summary><dl>' +
    '<div><dt>Code</dt><dd>WEB-START</dd></div><div><dt>Description</dt><dd>Starter website, up to 5 pages, mobile layout, contact form, Razorpay checkout integration. Gateway fees and hosting billed separately.</dd></div>' +
    '<div><dt>Unit</dt><dd>project</dd></div><div><dt>Area</dt><dd>Surat</dd></div><div><dt>Project type</dt><dd>Website</dd></div><div><dt>Rate</dt><dd>25000</dd></div></dl>' +
    '<p>Save the draft, then publish it. In the chatbot, ask “What is included in WEB-START?” or type “Add 1 WEB-START from workbook”.</p></details>' +
    '<div class="sheet-scroll"><table class="rate-sheet"><thead><tr><th scope="col">#</th>' + rateFields.map(field => '<th scope="col">' + field.label + '</th>').join('') +
    '<th scope="col">Remove</th></tr></thead><tbody>' + (rowHtml || '<tr><td colspan="8">Add a row to create a rate sheet here, or import a worksheet below.</td></tr>') +
    '</tbody></table></div><div class="controls"><button data-action="rate-add">＋ Add row</button><button class="primary" data-action="rate-save">Save draft</button>' +
    '<a href="/api/admin/rate-workbook/export">Download saved draft (.xlsx)</a><span class="small muted push" id="rate-dirty">' + (dirty ? 'Unsaved changes' : 'Draft saved') +
    '</span></div><div class="controls"><button class="primary" data-action="rate-publish">Publish saved rates</button>' +
    (data.publishedCount ? '<button class="quiet" data-action="rate-unpublish">Unpublish rates</button>' : '') + '</div></div>';
  const details = source ? '<div class="controls"><label>Worksheet<select id="rate-sheet-select">' + source.sheets.map(tab =>
    '<option value="' + escape(tab.name) + '"' + (tab.name === sheet ? ' selected' : '') + '>' + escape(tab.name) + '</option>').join('') +
    '</select></label><button data-action="rate-preview">Preview worksheet</button><button data-action="rate-import">Load into rate draft</button>' +
    '<a href="/api/admin/rate-workbook/sources/' + source.id + '">Download original workbook</a></div>' : '';
  const sourcePreview = preview ? '<p class="small muted">Previewing ' + preview.rows.length + ' of ' + preview.total + ' worksheet rows.</p>' +
    '<div class="sheet-scroll"><table class="rate-sheet source-sheet"><tbody>' + preview.rows.map(row => '<tr>' +
    row.map(cell => '<td>' + escape(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' : '';
  const library = '<div class="stack"><p class="muted small">Original .xlsx files stay in this library. Download an original to use formulas, formatting, charts, and other Excel features, then upload the updated file.</p>' +
    '<div class="controls"><button data-action="rate-upload">Upload .xlsx workbook</button><input id="rate-upload-file" type="file" accept=".xlsx" hidden></div>' +
    (data.sources.length ? '<label>Stored workbook<select id="rate-source-select">' + data.sources.map(item => '<option value="' + item.id + '"' +
      (item.id === source?.id ? ' selected' : '') + '>' + escape(item.name) + ' · ' + date(item.uploaded) + '</option>').join('') + '</select></label>' : '') +
    details + sourcePreview + '</div>';
  const knowledge = workbook.knowledge;
  const knowledgeStatus = knowledge ? escape(knowledge.name) + ' · Version ' + knowledge.version + ' · ' +
    knowledge.services + ' services · ' + knowledge.regions + ' price regions · ' + knowledge.prices + ' opening prices' : 'No pricing knowledge workbook published.';
  const knowledgePanel = panel('Pricing knowledge base', '<div class="stack"><p class="small muted">' + knowledgeStatus +
    '</p><div><button data-action="knowledge-upload">Upload and publish pricing Excel (.xlsx)</button><input id="knowledge-file" type="file" accept=".xlsx" hidden></div>' +
    '<p class="small muted">The workbook is scanned into the sections below. Publish price changes after reviewing them.</p></div>');
  return '<div class="dashboard rate-workbook">' + knowledgePanel + pricingWorkspace() + panel('Legacy rate sheet', editor, '<span class="small muted">' + escape(label) + '</span>') +
    '<details><summary>Archived spreadsheets</summary>' + library + '</details>' + '</div>';
}

const priceTabs = {prices: 'Regional prices', services: 'Services', regions: 'Countries', questions: 'Discovery questions', addOns: 'Add-ons'};
function pricingRows() {
  const base = workbook.pricing;
  if (!base) return {html: '', count: 0};
  const query = workbook.priceQuery.trim().toLowerCase();
  const services = new Map(base.services.map(service => [service.code, service]));
  const rows = base[workbook.priceTab].map((row, index) => ({row, index})).filter(({row}) => {
    if (workbook.priceTab === 'prices' && workbook.market && row.region !== workbook.market) return false;
    return !query || [Object.values(row).flat().join(' '), services.get(row.code)?.name, services.get(row.code)?.scope]
      .some(value => String(value || '').toLowerCase().includes(query));
  });
  const page = Math.min(workbook.pricePage, Math.max(0, Math.ceil(rows.length / 40) - 1));
  const html = rows.slice(page * 40, page * 40 + 40).map(({row, index}) => {
    if (workbook.priceTab === 'prices') {
      const service = services.get(row.code);
      return '<tr><td><strong>' + escape(row.code) + '</strong><br>' + escape(service?.name) +
        '<details><summary>Scope</summary>' + escape(service?.scope) + '</details></td><td>' + escape(row.regionName) +
        '<br><span class="small muted">' + escape(row.region) + '</span></td><td>' + escape(row.currency) +
        '</td><td>' + escape(row.unit) + '</td><td><input type="number" min="0" max="1000000" step=".01" data-price-index="' +
        index + '" aria-label="Price for ' + escape(row.code + ' ' + row.region) + '" value="' + escape(row.price) + '"></td></tr>';
    }
    const cells = workbook.priceTab === 'services' ? [row.code, row.name, row.scope, row.pricingModel] :
      workbook.priceTab === 'regions' ? [row.name, row.region, row.currency, row.aliases.join(', ')] :
      workbook.priceTab === 'questions' ? [row.question, row.stage, row.required, row.applies] :
      [row.code, row.name, row.applies, row.model];
    return '<tr>' + cells.map(cell => '<td>' + escape(cell) + '</td>').join('') + '</tr>';
  }).join('');
  return {html: html || '<tr><td colspan="5">No matching rows.</td></tr>', count: rows.length, page};
}
function pricingWorkspace() {
  if (!workbook.pricing) return '';
  const base = workbook.pricing;
  const columns = {prices: ['Service', 'Market', 'Currency', 'Unit', 'Opening price'], services: ['Code', 'Service', 'Scope', 'Pricing model'],
    regions: ['Country', 'Region', 'Currency', 'Aliases'], questions: ['Question', 'Stage', 'Required', 'Applies to'], addOns: ['Code', 'Add-on', 'Applies to', 'Model']};
  const rows = pricingRows();
  const markets = [...new Map(base.prices.map(row => [row.region, row.regionName])).entries()];
  return panel('Regional pricing workspace', '<div class="stack"><p class="small muted">Version ' + base.version +
    ' · Edit opening prices in their listed currency. Publishing updates future recommendations.</p>' +
    '<div class="controls">' + Object.entries(priceTabs).map(([key, label]) => '<button data-knowledge-tab="' + key +
      '" aria-pressed="' + (workbook.priceTab === key) + '">' + label + '</button>').join('') + '</div>' +
    '<div class="pricing-filters"><label>Search<input id="price-search" type="search" value="' + escape(workbook.priceQuery) +
    '" placeholder="Service, code, scope or market"></label>' + (workbook.priceTab === 'prices' ?
      '<label>Market<select id="price-market"><option value="">All markets</option>' + markets.map(([key, name]) =>
        '<option value="' + escape(key) + '" ' + (key === workbook.market ? 'selected' : '') + '>' + escape(name + ' / ' + key) + '</option>').join('') + '</select></label>' : '') +
    '</div><div class="sheet-scroll"><table class="rate-sheet pricing-table"><thead><tr>' + columns[workbook.priceTab].map(col =>
      '<th>' + col + '</th>').join('') + '</tr></thead><tbody id="pricing-rows">' + rows.html + '</tbody></table></div>' +
    '<div class="controls"><button data-action="price-prev">← Previous</button><span id="price-count" class="small muted">' +
    priceCount(rows) + '</span><button data-action="price-next">Next →</button></div>' +
    '<div class="controls"><button class="primary" data-action="price-publish" ' + (!workbook.priceDirty ? 'disabled' : '') +
    '>Publish price changes</button><button data-action="price-reload">Reload published prices</button><span id="price-dirty" class="small muted">' +
    (workbook.priceDirty ? 'Unsaved price changes' : 'Published prices') + '</span></div></div>');
}
function priceCount(rows) {
  return rows.count ? (rows.page * 40 + 1) + '–' + Math.min((rows.page + 1) * 40, rows.count) + ' of ' + rows.count : '0 rows';
}
function updatePricingRows() {
  const rows = pricingRows();
  document.querySelector('#pricing-rows').innerHTML = rows.html;
  document.querySelector('#price-count').textContent = priceCount(rows);
}
async function loadPricing() {
  workbook.pricing = await api('/admin/knowledge/pricing');
  workbook.priceDirty = false;
}

function updateRateWorkbook(data, sourceId = workbook.source?.id) {
  workbook.data = data;
  workbook.dirty = false;
  workbook.source = data.sources.find(item => item.id === sourceId) || data.sources[0] || null;
  workbook.sheet = workbook.source?.sheets[0]?.name || '';
  workbook.preview = null;
}

async function loadWorkbooks() {
  const [rates, knowledge] = await Promise.all([api('/admin/rate-workbook'), api('/admin/knowledge'), loadPricing()]);
  updateRateWorkbook(rates);
  workbook.knowledge = knowledge;
}

function markRateDirty() {
  workbook.dirty = true;
  const message = document.querySelector('#rate-dirty');
  if (message) message.textContent = 'Unsaved changes';
}

async function ratePicker() {
  if ((state.quote?.data.currency || 'INR') !== 'INR') throw new Error('Use the pricing knowledge base for regional rates in this currency.');
  const catalog = await api('/rates');
  const form = modal('Published rates', '<label>Search by code, item, area, or project type<input id="published-rate-search" type="search"></label>' +
    '<label>Rate<select name="code" required></select></label><label>Quantity<input name="quantity" type="number" min=".001" max="10000" step=".001" value="1" required></label>' +
    '<p id="published-rate-summary" class="small muted"></p>', 'Add to quotation');
  const select = form.elements.code;
  const summary = form.querySelector('#published-rate-summary');
  const add = form.querySelector('button.primary');
  function filter() {
    const term = form.querySelector('#published-rate-search').value.trim().toLowerCase();
    const matches = catalog.rows.filter(row => [row.code, row.description, row.unit, row.area, row.project].some(value => value.toLowerCase().includes(term)));
    select.innerHTML = matches.map(row => '<option value="' + escape(row.code) + '">' + escape([row.code, row.description, row.area, row.project].filter(Boolean).join(' · ')) + '</option>').join('');
    add.disabled = !matches.length;
    showRate();
  }
  function showRate() {
    const row = catalog.rows.find(item => item.code === select.value);
    summary.textContent = row ? money.format(row.rate) + ' per ' + row.unit + ' · Published version ' + catalog.version :
      catalog.rows.length ? 'No matching rates.' : 'The administrator has not published a rate workbook yet.';
  }
  form.querySelector('#published-rate-search').addEventListener('input', filter);
  select.addEventListener('change', showRate);
  filter();
  form.handleSubmit = async values => {
    if (!state.quote) await createQuote();
    const quote = state.quote;
    state.quote = await api('/quotes/' + quote.id + '/rate', {method: 'POST', data: {
      code: values.code, quantity: values.quantity, version: catalog.version, revision: quote.revision,
    }});
    await refresh();
    render();
    toast('Published rate added to the quotation.');
  };
}

async function refresh() {
  const admin = state.user.role === 'admin';
  const [quotes, access, activity, reviews, users, regions] = await Promise.all([
    api('/quotes?q=' + encodeURIComponent(state.query)), api('/access'), api('/activity'),
    admin ? api('/admin/reviews') : [], admin ? api('/admin/users') : [], api('/knowledge/regions'),
  ]);
  Object.assign(state, {quotes, access, activity, reviews, users, regions});
}

let openSequence = 0;
async function openQuote(id, pane = 'chat') {
  const turn = ++openSequence;
  const selected = await api('/quotes/' + id);
  if (turn !== openSequence) return;
  state.quote = selected;
  sessionStorage.setItem('lastQuote:' + state.user.id, id);
  setView('quotes');
  state.pane = pane;
  render();
}

function setView(view, {replace = false} = {}) {
  Object.assign(state, {view, menu: false});
  const path = viewPaths[view];
  if (path !== location.pathname || location.search) {
    if (replace) history.replaceState({}, '', path);
    else history.pushState({}, '', path);
  }
}

async function createQuote() {
  if (creatingQuote) return creatingQuote;
  openSequence++;
  creatingQuote = (async () => {
    state.quote = await api('/quotes', {method: 'POST', data: {}});
    sessionStorage.setItem('lastQuote:' + state.user.id, state.quote.id);
    state.query = '';
    state.pane = 'chat';
    await refresh();
  })();
  render();
  try { await creatingQuote; }
  finally { creatingQuote = null; render(); }
}

async function send(message) {
  if (state.busy) return;
  state.busy = true;
  try {
    if (creatingQuote) await creatingQuote;
    if (!state.quote) await createQuote();
    const form = document.querySelector('#compose');
    if (form) {
      form.querySelector('textarea').value = message;
      form.querySelector('button.primary').disabled = true;
      form.querySelector('button.primary').textContent = 'Working…';
    }
    const quote = state.quote;
    const updated = await api('/quotes/' + quote.id + '/chat', {method: 'POST', data: {message, revision: quote.revision}});
    if (state.quote?.id === quote.id) state.quote = updated;
    await refresh();
    render();
  } finally {
    state.busy = false;
    const sendButton = document.querySelector('#compose button.primary');
    if (sendButton) {
      sendButton.disabled = false;
      sendButton.textContent = 'Send ↗';
    }
  }
}

function modal(title, body, action) {
  const dialog = document.querySelector('#dialog');
  dialog.innerHTML = '<form class="stack" id="dialog-form"><h2>' + title + '</h2>' + body +
    '<div class="controls"><button type="button" data-action="close">Close</button>' +
    (action ? '<button class="primary push">' + action + '</button>' : '') + '</div></form>';
  dialog.showModal();
  return dialog.querySelector('form');
}

function itemRow(item = {}) {
  return '<div class="item-fields"><label>Description<input name="description" maxlength="240" required value="' + escape(item.description) +
    '"></label><label>Qty<input name="quantity" type="number" min=".001" max="10000" step=".001" required value="' + escape(item.quantity) +
    '"></label><label>Rate<input name="rate" type="number" min="0" max="1000000" step=".01" required value="' + escape(item.rate) +
    '"></label><label>Billing<select name="billing"><option value="once">One time</option><option value="monthly"' +
    (item.billing === 'monthly' ? ' selected' : '') + '>Monthly</option></select></label><button type="button" data-action="remove-item" aria-label="Remove item">×</button>' +
    '<label class="item-scope">Scope<textarea name="scope" maxlength="500" rows="2">' + escape(item.scope) + '</textarea></label></div>';
}

function edit() {
  const quote = state.quote;
  const fields = [['client','Client'], ['address','Address'], ['delivery','Delivery (or use First look)'], ['validity','Validity (optional)'], ['firstLook','First look (optional)'], ['payment','Payment (or use schedule)'], ['title','Proposal title']];
  const extended = [['objective','Project goal'],['deliverables','What we will deliver'],['team','Team and quality checks'],['technology','Proposed technology'],['assumptions','What the client provides'],['exclusions','What is outside the price'],['runningCosts','Costs paid separately'],['support','Support after launch'],['milestones','Payment schedule · one per line, e.g. Start: 40% and Handover: 60% on separate lines'],['clientQuestions','Client questions · one per line, separate PDF'],['notes','Notes']];
  const form = modal('Edit proposal', '<div class="editor-grid">' + fields.map(([key, title]) =>
    '<label>' + title + '<input name="' + key + '" value="' + escape(quote.data[key]) + '" maxlength="' + (key === 'title' ? '100' : '240') + '"></label>').join('') +
    '</div>' +
    '<details open><summary>Proposal details</summary><button type="button" data-action="write-proposal">Draft from conversation</button><p class="muted small">Adds missing details for you to review. Prices and existing text stay as entered.</p><div class="stack">' + extended.map(([key, label]) => '<label>' + label + '<textarea maxlength="1200" name="' + key + '">' +
      escape(quote.data[key]) + '</textarea></label>' + (key === 'milestones' ? '<button type="button" data-action="sample-schedule">Use four payments · 25%, 25%, 30%, 20%</button>' : '')).join('') + '</div></details><h3>Line items</h3>' +
    '<div class="stack" id="editor-items">' + quote.data.items.map(itemRow).join('') + '</div><div><button type="button" data-action="add-item">＋ Add item</button></div>', 'Save details');
  form.handleSubmit = async () => {
    const values = Object.fromEntries(new FormData(form));
    const data = Object.fromEntries([...fields, ...extended].map(([key]) => [key, values[key]]));
    data.items = [...form.querySelectorAll('.item-fields')].map(row =>
      Object.fromEntries([...row.querySelectorAll('input,select,textarea')].map(input => [input.name, input.value])));
    state.quote = await api('/quotes/' + quote.id, {method: 'PATCH', data: {data, revision: quote.revision}});
    await refresh();
    render();
  };
}

async function review(statusValue, note = '') {
  state.quote = await api('/admin/quotes/' + state.quote.id + '/review', {method: 'POST', data: {status: statusValue, note}});
  await refresh();
  render();
}

async function click(button) {
  if (button.dataset.auth === 'change') {
    signIn = null;
    return auth();
  }
  if (button.dataset.auth === 'resend' && signIn) {
    if (Date.now() - signIn.requested < 60_000) throw new Error('Please wait one minute between code requests.');
    const result = await api('/login/' + signIn.role + '/request', {method: 'POST', data: {email: signIn.email}});
    signIn.requested = Date.now();
    return toast(result.message);
  }
  const {action, view, pane, quote, suggestion, request, access, decision, user, active} = button.dataset;
  if (view) {
    if (view === 'leads' && state.user.role !== 'admin') return;
    if (state.view === 'workbook' && workbook.priceDirty && !confirm('Leave unpublished price changes?')) return;
    if (state.view === 'workbook' && workbook.dirty && !confirm('Leave the rate workbook without saving your changes?')) return;
    if (state.view === 'workbook') workbook.dirty = false;
    setView(view);
    if (view === 'quotes') state.pane = 'chat';
    await refresh();
    if (view === 'leads') await loadLeads();
    return render();
  }
  if (button.dataset.knowledgeTab) {
    workbook.priceTab = button.dataset.knowledgeTab;
    workbook.pricePage = 0;
    workbook.priceQuery = '';
    return render();
  }
  if (action === 'focus-invite') {
    document.querySelector('#invite-form input').focus();
    return;
  }
  if (action === 'new-lead') {
    const form = modal('New lead', '<label>Company name<input required name="client" maxlength="160"></label>', 'Open or create lead');
    form.handleSubmit = async values => {
      state.lead = await api('/leads', {method:'POST', data:values});
      Object.assign(state,{leadSearch:'',historyTab:false,editLead:false});
      await loadLeads();
      render();
    };
    return;
  }
  if (action === 'extra-field') {
    const form = modal('Add field','<label>Field name<input name="label" required maxlength="60" pattern="[a-zA-Z0-9 ]+"></label><label>Value<input required name="value" maxlength="500"></label>', 'Save field');
    form.handleSubmit = async values => {
      const label = values.label.trim().toLowerCase().replace(/ +/g,' ').replace(/\b\w/g, c => c.toUpperCase());
      if (Object.hasOwn(state.lead.data.fields,label)) throw new Error('This field exists. Use Edit to change it.');
      await saveLeadFields({[label]:values.value});
    };
    return;
  }
  if (['edit-lead','cancel-lead','sheet-tab','events-tab'].includes(action)) {
    state.editLead = action === 'edit-lead';
    state.historyTab = action === 'events-tab';
    return render();
  }
  if (button.dataset.lead) {
    state.historyTab = state.editLead = false;
    await openLead(button.dataset.lead);
    return render();
  }
  if (pane) {
    state.pane = pane;
    return render();
  }
  if (quote) return openQuote(quote, state.view === 'admin' ? 'preview' : 'chat');
  if (suggestion) return send(suggestion);
  if (request) {
    const form = modal(names[request], '<label>Reason<textarea name="reason" maxlength="400" required></textarea></label>', 'Send request');
    form.handleSubmit = async values => {
      await api('/quotes/' + state.quote.id + '/access', {method: 'POST', data: {kind: request, reason: values.reason}});
      await refresh();
      render();
      toast('Access request submitted.');
    };
    return;
  }
  if (access) {
    const form = modal(button.textContent, '<label>Note<textarea name="note" maxlength="400"></textarea></label>', 'Confirm');
    form.handleSubmit = async values => {
      await api('/admin/access/' + access, {method: 'POST', data: {decision, note: values.note}});
      await refresh();
      render();
    };
    return;
  }
  if (user) {
    const account = state.users.find(row => row.id === user);
    if (account?.role === 'admin' && active === 'false' &&
        !confirm('Disable ' + account.name + ' and sign them out on all devices?')) return;
    await api('/admin/users/' + user + '/status', {method: 'POST', data: {active: active === 'true'}});
    await refresh();
    return render();
  }
  if (button.dataset.removeUser) {
    const account = state.users.find(row => row.id === button.dataset.removeUser);
    if (!account) return;
    const form = modal('Remove account', '<p class="small muted">Remove ' + escape(account.name) +
      ' from P3Q Operations? This revokes sign-in, sessions, and permissions. Quotation history remains available to administrators.</p>', 'Remove account');
    form.handleSubmit = async () => {
      await api('/admin/users/' + account.id, {method: 'DELETE'});
      await refresh();
      render();
      toast('Account removed.');
    };
    return;
  }
  if (button.dataset.rateRemove !== undefined) {
    workbook.data.rows.splice(Number(button.dataset.rateRemove), 1);
    markRateDirty();
    return render();
  }
  if (action === 'open-workbook') {
    await loadWorkbooks();
    setView('workbook');
    return render();
  }
  if (action === 'rate-picker') return ratePicker();
  if (action === 'rate-upload') return document.querySelector('#rate-upload-file').click();
  if (action === 'knowledge-upload') return document.querySelector('#knowledge-file').click();
  if (action === 'price-prev' || action === 'price-next') {
    const count = pricingRows().count;
    workbook.pricePage = Math.max(0, Math.min(Math.ceil(count / 40) - 1, workbook.pricePage + (action === 'price-next' ? 1 : -1)));
    updatePricingRows();
    return;
  }
  if (action === 'price-reload') {
    if (workbook.priceDirty && !confirm('Discard unpublished price changes?')) return;
    await loadPricing();
    return render();
  }
  if (action === 'price-publish') {
    const prices = workbook.pricing.prices.map(({region, code, price}) => ({region, code, price}));
    workbook.knowledge = await api('/admin/knowledge/pricing', {method: 'PUT', data: {version: workbook.pricing.version, prices}});
    await loadPricing();
    render();
    return toast('Regional prices published.');
  }
  if (action === 'rate-add') {
    if (workbook.data.rows.length >= maxRateRows) throw new Error('The rate sheet has reached its row limit.');
    workbook.data.rows.push({});
    markRateDirty();
    render();
    document.querySelector('[data-rate-row="' + (workbook.data.rows.length - 1) + '"][data-field="code"]').focus();
    return;
  }
  if (action === 'rate-save') {
    const data = await api('/admin/rate-workbook', {method: 'PUT', data: {
      revision: workbook.data.revision, rows: workbook.data.rows,
    }});
    updateRateWorkbook(data);
    render();
    return toast('Rate draft saved.');
  }
  if (action === 'rate-publish' || action === 'rate-unpublish') {
    const enabled = action === 'rate-publish';
    if (enabled && workbook.dirty) throw new Error('Save the draft before publishing.');
    if (!enabled && workbook.dirty) throw new Error('Save your draft before unpublishing.');
    const data = await api('/admin/rate-workbook/publish', {method: 'POST', data: {revision: workbook.data.revision, enabled}});
    updateRateWorkbook(data);
    render();
    return toast(enabled ? 'Quotation rates published.' : 'Quotation rates unpublished.');
  }
  if (action === 'rate-preview' || action === 'rate-import') {
    const importing = action === 'rate-import';
    if (importing && workbook.data.rows.length && !confirm('Replace the current rate draft with the selected worksheet?')) return;
    const params = new URLSearchParams({name: workbook.sheet, mode: importing ? 'import' : 'preview'});
    const result = await api('/admin/rate-workbook/sources/' + workbook.source.id + '/sheet?' + params);
    if (importing) {
      workbook.data.rows = result.rows;
      markRateDirty();
    } else workbook.preview = result;
    render();
    return;
  }
  if (action === 'new') {
    if (creatingQuote || state.busy) return;
    state.quote = null;
    return createQuote();
  }
  if (action === 'toggle-preview') {
    if (matchMedia('(max-width: 900px)').matches) state.pane = 'preview';
    else state.previewOpen = state.previewOpen === false;
    return render();
  }
  if (action === 'edit') return edit();
  if (action === 'menu') {
    state.menu = !state.menu;
    document.querySelector('.shell').dataset.menu = state.menu ? 'open' : 'closed';
    button.setAttribute('aria-expanded', String(state.menu));
    return;
  }
  if (action === 'top') return window.scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  if (action === 'attach') return document.querySelector('#attachment').click();
  if (action === 'mic') {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    const speech = new Speech();
    speech.lang = 'en-IN';
    speech.onresult = event => {
      const textarea = document.querySelector('#compose textarea');
      if (textarea) textarea.value += (textarea.value ? ' ' : '') + event.results[0][0].transcript;
    };
    speech.onerror = () => toast('Voice input was unavailable.');
    return speech.start();
  }
  if (action === 'close') return document.querySelector('#dialog').close();
  if (action === 'add-item') {
    const items = document.querySelector('#editor-items');
    if (items.children.length < 100) items.insertAdjacentHTML('beforeend', itemRow());
    return;
  }
  if (action === 'remove-item') return button.closest('.item-fields').remove();
  if (action === 'submit') {
    state.quote = await api('/quotes/' + state.quote.id + '/submit', {method: 'POST', data: {revision: state.quote.revision}});
    await refresh();
    render();
    return toast('Quotation submitted for review.');
  }
  if (action === 'review-approve') {
    const form = modal('Approve quotation', '<p class="muted small">This locks the approved quotation and enables PDF access requests.</p>', 'Approve');
    form.handleSubmit = () => review('Approved');
    return;
  }
  if (action === 'review-changes') {
    const form = modal('Request quotation changes', '<label>Review note<textarea name="note" maxlength="400" required></textarea></label>', 'Send back');
    form.handleSubmit = values => review('Changes requested', values.note);
    return;
  }
  if (action === 'sample-schedule') {
    const input = button.closest('form').elements.namedItem('milestones');
    if (input.value.trim() && !confirm('Replace this payment schedule?')) return;
    input.value = 'Advance: 25%\nDesign approval: 25%\nDevelopment complete: 30%\nGo-live and handover: 20%';
    input.rows = 5;
    input.focus();
    return;
  }
  if (action === 'write-proposal') {
    const form = button.closest('form');
    const quote = state.quote;
    button.disabled = true;
    button.textContent = 'Writing draft…';
    try {
      const draft = await api('/quotes/' + quote.id + '/proposal',{method:'POST',data:{revision:quote.revision}});
      if (!form.isConnected || state.quote?.id !== quote.id) return;
      let added = 0;
      for (const [key,value] of Object.entries(draft)) {
        const control = form.elements.namedItem(key);
        if (control && !control.value.trim()) {control.value = value; added++;}
      }
      toast(added ? 'Read the suggestions before saving.' : 'No empty fields to fill.');
    } finally {button.disabled = false;button.textContent = 'Draft from conversation';}
    return;
  }
  if (action === 'pdf' || action === 'questions-pdf') {
    const result = await fetch('/api/quotes/' + state.quote.id + '/pdf' + (action === 'questions-pdf' ? '?document=questions' : ''));
    if (!result.ok) throw new Error((await result.json()).error);
    const url = URL.createObjectURL(await result.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = (state.quote.data.title || state.quote.data.client || state.quote.number).replace(/[^a-zA-Z0-9 .()-]/g,' ').trim() +
      (action === 'questions-pdf' ? ' Client Questions.pdf' : ' Quotation.pdf');
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  if (action === 'delete-lead') {
    const lead = state.leads.find(item => item.id === button.dataset.target);
    if (!lead || !confirm('Permanently delete ' + lead.client + ' and its contacts, history and access grants? Quotes and backups stay saved. This cannot be undone.')) return;
    await api('/leads/' + lead.id, {method: 'DELETE', data: {revision: lead.revision}});
    if (state.lead?.id === lead.id) state.lead = null;
    await loadLeads();
    render();
    return;
  }
  if (action === 'logout') {
    await api('/logout', {method: 'POST'});
    location.href = state.user.role === 'admin' ? '/admin/login' : '/login';
  }
}

app.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || (button.type === 'submit' && button.form)) return;
  click(button).catch(error => toast(error.message));
});

app.addEventListener('submit', async event => {
  const form = event.target;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  try {
    if (form.id === 'auth-form') {
      const {action, role} = form.dataset;
      if (action === 'request') {
        await api('/login/' + role + '/request', {method: 'POST', data: values});
        signIn = {role, email: values.email, requested: Date.now()};
        auth();
        document.querySelector('input[name="code"]').focus();
        return;
      }
      state.user = await api(action === 'setup' ? '/setup' : '/login/' + role + '/verify', {
        method: 'POST', data: action === 'setup' ? values : {email: signIn.email, code: values.code},
      });
      signIn = null;
      await loadWorkspace();
    } else if (form.id === 'compose') {
      await send(values.message);
    } else if (form.id === 'lead-fields') {
      const changed = {};
      for (const input of form.querySelectorAll('[data-field]')) {
        if (input.value !== (state.lead.data.fields[input.dataset.field] || '')) changed[input.dataset.field] = input.value;
      }
      if (!Object.keys(changed).length) { state.editLead = false; return render(); }
      await saveLeadFields(changed);
    } else if (form.id === 'lead-create') {
      const lead = await api('/leads', {method: 'POST', data: values});
      state.lead = lead;
      await loadLeads();
      render();
    } else if (form.id === 'lead-chat') {
      const lead = state.lead;
      const result = await api('/leads/' + lead.id + '/chat', {method: 'POST', data: {message: values.message, revision: lead.revision}});
      Object.assign(state, {lead: result.lead, leadQuestion: result.question, leadEvents: result.events});
      state.leads = await api('/leads');
      render();
      toast('Lead details saved.');
    } else if (form.id === 'dialog-form') {
      if (form.handleSubmit) await form.handleSubmit(values);
      else document.querySelector('#dialog').close();
    } else if (form.id === 'invite-form') {
      const result = await api('/admin/invite', {method: 'POST', data: values});
      await refresh();
      render();
      toast((result.role === 'admin' ? 'Administrator' : 'Employee') + ' welcome email sent.');
    }
  } catch (error) {
    toast(error.message);
  } finally {
    if (submit) submit.disabled = false;
  }
});

app.addEventListener('change', async event => {
  if (event.target.id === 'region-select') {
    const country = event.target.value;
    if (!country) return;
    const draft = document.querySelector('#compose textarea')?.value || '';
    const composer = document.querySelector('#compose textarea');
    const sendButton = document.querySelector('#compose button.primary');
    if (composer) composer.disabled = true;
    if (sendButton) sendButton.disabled = true;
    try {
      if (creatingQuote) await creatingQuote;
      if (!state.quote) await createQuote();
      state.quote = await api('/quotes/' + state.quote.id + '/region', {
        method: 'POST', data: {country, revision: state.quote.revision},
      });
      render();
      const restored = document.querySelector('#compose textarea');
      if (restored) restored.value = draft;
      toast('Market selected.');
    } catch (error) {
      render();
      const restored = document.querySelector('#compose textarea');
      if (restored) restored.value = draft;
      toast(error.message);
    }
    return;
  }
  if (event.target.id === 'knowledge-file') {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (workbook.priceDirty && !confirm('Replace unpublished price changes with the uploaded workbook?')) return;
      if (!/\.xlsx$/i.test(file.name) || file.size > 1_048_576) throw new Error('Choose an .xlsx file up to 1 MB.');
      workbook.knowledge = await api('/admin/knowledge?name=' + encodeURIComponent(file.name), {
        method: 'POST', raw: file, headers: {'Content-Type': 'application/octet-stream'},
      });
      await loadPricing();
      render();
      toast('Quotation knowledge published.');
    } catch (error) {
      toast(error.message);
    } finally {
      event.target.value = '';
    }
    return;
  }
  if (event.target.id === 'rate-source-select') {
    workbook.source = workbook.data.sources.find(item => item.id === Number(event.target.value));
    workbook.sheet = workbook.source.sheets[0].name;
    workbook.preview = null;
    return render();
  }
  if (event.target.id === 'rate-sheet-select') {
    workbook.sheet = event.target.value;
    workbook.preview = null;
    return render();
  }
  if (event.target.id === 'rate-upload-file') {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 1_048_576) throw new Error('Choose an .xlsx file up to 1 MB.');
      const data = await api('/admin/rate-workbook/sources?name=' + encodeURIComponent(file.name), {
        method: 'POST', raw: file, headers: {'Content-Type': 'application/octet-stream'},
      });
      workbook.data.sources = data.sources;
      workbook.source = data.sources[0];
      workbook.sheet = workbook.source.sheets[0].name;
      workbook.preview = null;
      render();
      toast('Original workbook saved. Select a worksheet to preview or load its rates.');
    } catch (error) {
      toast(error.message);
    } finally {
      event.target.value = '';
    }
    return;
  }
  if (event.target.id !== 'attachment') return;
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (/\.(txt|csv)$/i.test(file.name)) {
      if (file.size > 10_000) throw new Error('Text files must be at most 10 KB.');
      const text = await file.text();
      if (!text.trim()) throw new Error('The attachment is empty.');
      if (!state.quote) await createQuote();
      const textarea = document.querySelector('#compose textarea');
      textarea.value = (textarea.value ? textarea.value + '\n\n' : '') + text;
      textarea.focus();
      toast('Attachment added to the message. Review it and select Send.');
    } else if (/\.xlsx$/i.test(file.name)) {
      if (file.size > 1_048_576) throw new Error('Workbooks must be at most 1 MB.');
      if (state.quote?.data.items.length && !confirm('Replace the current line items with this workbook?')) return;
      if (!state.quote) await createQuote();
      state.quote = await api('/quotes/' + state.quote.id + '/workbook', {
        method: 'POST', raw: file, headers: {'Content-Type': 'application/octet-stream', 'X-Quote-Revision': state.quote.revision},
      });
      await refresh();
      render();
    } else {
      throw new Error('Choose an XLSX, TXT, or CSV attachment.');
    }
  } catch (error) {
    toast(error.message);
  } finally {
    event.target.value = '';
  }
});

app.addEventListener('input', async event => {
  if (event.target.id === 'price-search') {
    workbook.priceQuery = event.target.value;
    workbook.pricePage = 0;
    updatePricingRows();
    return;
  }
  if (event.target.dataset.priceIndex !== undefined) {
    workbook.pricing.prices[Number(event.target.dataset.priceIndex)].price = event.target.value;
    workbook.priceDirty = true;
    document.querySelector('#price-dirty').textContent = 'Unsaved price changes';
    document.querySelector('[data-action="price-publish"]').disabled = false;
    return;
  }
  if (event.target.dataset.rateRow !== undefined) {
    const {rateRow, field} = event.target.dataset;
    workbook.data.rows[Number(rateRow)][field] = event.target.value;
    markRateDirty();
    return;
  }
  if (event.target.id !== 'search') return;
  state.query = event.target.value;
  const request = ++listRequest;
  try {
    const rows = await api('/quotes?q=' + encodeURIComponent(state.query));
    if (request !== listRequest) return;
    state.quotes = rows;
    const list = document.querySelector('#history-list');
    if (list) list.innerHTML = historyRows();
  } catch (error) {
    toast(error.message);
  }
});

app.addEventListener('paste', event => {
  if (event.target.dataset.rateRow === undefined) return;
  const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
  if (!/[\t\n]/.test(text)) return;
  event.preventDefault();
  const firstRow = Number(event.target.dataset.rateRow);
  const firstCol = rateFields.findIndex(field => field.key === event.target.dataset.field);
  const rows = text.replace(/\n$/, '').split('\n').map(line => line.split('\t'));
  if (firstRow + rows.length > maxRateRows || rows.some(cells => firstCol + cells.length > rateFields.length)) {
    return toast('The pasted cells extend beyond the rate sheet.');
  }
  rows.forEach((cells, index) => {
    const row = workbook.data.rows[firstRow + index] ||= {};
    cells.forEach((cell, col) => { row[rateFields[firstCol + col].key] = cell; });
  });
  markRateDirty();
  render();
});

async function loadWorkspace() {
  const path = location.pathname.replace(/\/$/, '') || '/';
  let view = Object.keys(viewPaths).find(key => viewPaths[key] === path);
  if (!view) view = state.user.role === 'admin' && path === '/admin/login' ? 'admin' : 'quotes';
  if (['admin', 'workbook', 'leads'].includes(view) && state.user.role !== 'admin') view = 'quotes';
  setView(view, {replace: true});
  await refresh();
  if (view === 'workbook') await loadWorkbooks();
  if (view === 'leads') await loadLeads();
  if (view === 'quotes' && !state.quote && state.quotes.length) {
    const last = sessionStorage.getItem('lastQuote:' + state.user.id);
    const selected = state.quotes.find(row => row.id === last) || state.quotes[0];
    state.quote = await api('/quotes/' + selected.id);
  }
  render();
}

async function start() {
  try {
    state.user = await api('/me');
    await loadWorkspace();
  } catch (error) {
    auth();
    if (error.status !== 401) toast(error.message);
  }
}

setInterval(async () => {
  if (state.user?.role !== 'admin' || document.hidden) return;
  try {
    const [access, reviews] = await Promise.all([api('/access'), api('/admin/reviews')]);
    const counts = rows => rows.filter(row => row.status === 'Pending').length;
    if (counts(access) > counts(state.access) || reviews.length > state.reviews.length) toast('New quotation or access request awaiting review.');
    const changed = JSON.stringify(access) !== JSON.stringify(state.access) || JSON.stringify(reviews) !== JSON.stringify(state.reviews);
    Object.assign(state, {access, reviews});
    if (changed && !['quotes', 'workbook'].includes(state.view) && !document.querySelector('dialog[open]') && !document.querySelector('form:focus-within')) render();
  } catch {
    // Polling is best effort. Active requests display their own errors.
  }
}, 20_000);
window.addEventListener('popstate', () => {
  if (state.user) loadWorkspace().catch(error => toast(error.message));
  else auth();
});
start();

document.addEventListener('click', event => {
  const tab = event.target.closest('[data-section]');
  if (!tab) return;
  const panel = tab.closest('.preview');
  panel.dataset.section = tab.dataset.section;
  for (const button of panel.querySelectorAll('button[data-section]')) {
    button.setAttribute('aria-pressed', String(button === tab));
  }
});

app.addEventListener('input', event => {
  if (event.target.id === 'team-filter') {
    const term = event.target.value.trim().toLowerCase();
    const rows = [...document.querySelectorAll('.team-list tbody tr')];
    rows.forEach((row,i) => {
      const user = state.users[i];
      row.hidden = ![user.name,user.email,user.role,row.cells[2].textContent].join(' ').toLowerCase().includes(term);
    });
    document.querySelector('#team-empty').hidden = rows.some(row => !row.hidden);
  }
  if (event.target.id === 'find-lead') {
    state.leadSearch = event.target.value;
    filterClients();
  }
});
