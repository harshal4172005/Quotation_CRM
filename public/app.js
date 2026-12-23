import {maxRateRows, rateFields} from './rate-fields.js';

const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const state = {user: null, quotes: [], quote: null, view: 'quotes', pane: 'chat', menu: false, query: '', busy: false, access: [], activity: [], reviews: [], users: []};
const viewPaths = {quotes: '/quotation', admin: '/admin', workbook: '/admin/workbook', permissions: '/permissions', activity: '/activity'};
const workbook = {data: null, dirty: false, source: null, sheet: '', preview: null};
let signIn = null;
const names = {pdf: 'PDF download', screenshot: 'Screenshot permission', recording: 'Recording permission'};
const money = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR', maximumFractionDigits: 2});
const termLabels = {delivery: 'Delivery', validity: 'Validity', payment: 'Payment', notes: 'Notes'};
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[character]);
const initials = name => name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
const status = value => '<span class="status ' + escape(value.toLowerCase().replaceAll(' ', '-')) + '">' + escape(value) + '</span>';
const date = value => {
  const time = typeof value === 'number' ? value : Date.parse(String(value).replace(' ', 'T') + 'Z');
  return new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}).format(time);
};
let toastTimer;
let listRequest = 0;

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
  return '<div class="brand"><span class="brand-mark" aria-hidden="true">✦</span><span class="brand-copy"><strong>P3Q</strong><small>Operations</small></span></div>';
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
  const titles = {quotes: 'Quotation Workspace', permissions: 'Permissions', activity: 'Activity log', admin: 'Administration', workbook: 'Rate workbook'};
  const subtitles = {quotes: 'Build, review, and approve quotations with the company assistant.', permissions: 'Review access requests and current grants.', activity: 'Quotation, account, and access events.', admin: 'Review quotations and manage employee accounts.', workbook: 'Manage the Excel rates available to quotation staff.'};
  app.innerHTML = '<div class="shell" data-menu="' + (state.menu ? 'open' : 'closed') + '"><aside class="sidebar">' + brand() +
    '<nav class="nav" aria-label="Main">' + navItem('quotes', '▤', 'Quotations') + navItem('permissions', '◈', 'Permissions', admin ? pending : 0) +
    navItem('activity', '↝', 'Activity log') + (admin ? navItem('admin', '⚙', 'Admin', state.reviews.length) : '') + '</nav>' +
    '<div class="profile"><div class="identity"><span class="avatar">' + escape(initials(user.name)) + '</span><div><strong class="small">' + escape(user.name) +
    '</strong><span class="small muted">' + (admin ? 'Administrator' : 'Employee') + '</span></div></div><button class="quiet" data-action="logout">Sign out</button></div></aside>' +
    '<main class="main"><header class="topbar"><div class="heading"><button class="mobile-menu quiet icon-button" data-action="menu" aria-label="Toggle menu">☰</button>' +
    '<span class="heading-icon" aria-hidden="true">▤</span><div><h1>' + titles[state.view] + '</h1><p>' + subtitles[state.view] +
    '</p></div></div>' + (state.view === 'quotes' ? '<span class="watermark-badge">● &nbsp; Watermarked previews</span>' : '') + '</header>' +
    (state.view === 'quotes' ? workspace() : state.view === 'permissions' ? permissions() : state.view === 'activity' ? activity() : state.view === 'workbook' ? rateWorkbookPage() : administration()) +
    '</main></div><dialog id="dialog"></dialog>';
  const thread = document.querySelector('.thread');
  if (thread) thread.scrollTop = thread.scrollHeight;
}

function panel(title, body, extra = '') {
  return '<section class="panel"><header class="panel-head"><h2>' + title + '</h2>' + extra + '</header><div class="panel-body">' + body + '</div></section>';
}

function workspace() {
  const quote = state.quote;
  const history = '<section class="panel history"><header class="panel-head"><h2>Quotation history</h2></header><div class="panel-body">' +
    '<label><span>Search quotations</span><input id="search" type="search" placeholder="Client or quotation number" value="' + escape(state.query) + '"></label><div class="history-list" id="history-list">' +
    historyRows() + '</div></div></section>';
  const panels = [['chat', 'Assistant'], ['history', 'History'], ['preview', 'Preview']].map(([id, label]) =>
    '<button class="pane-' + id + '" data-pane="' + id + '" aria-pressed="' + (state.pane === id) + '">' + label + '</button>').join('');
  return '<nav class="switcher" aria-label="Quotation views">' + panels + '</nav><div class="workspace" data-pane="' + state.pane + '">' +
    history + thread(quote) + preview(quote) + '</div>';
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
      (message.source ? '<span class="small muted">' + escape({local:'Local extraction', workbook:'Published rate workbook', nvidia:'Nemotron', gemini:'Gemini', xai:'Grok', groq:'Groq'}[message.source]) + '</span>' : '') +
      '</div></div>';
  }).join('');
  const keys = !quote || editable(quote);
  const suggestions = quote && editable(quote) && !quote.data.payment ?
    '<div class="controls suggestions"><button data-suggestion="Payment terms: 50% advance, 50% before dispatch">50% advance</button><button data-suggestion="Payment terms: Net 30 days">Net 30 days</button></div>' : '';
  return '<section class="panel chat"><header class="panel-head"><div><h2>Quotation Assistant</h2><span class="small muted">' +
    (quote ? escape(quote.number) + ' · Auto-save on' : 'New conversation') +
    '</span></div><button class="primary" data-action="new">＋ New quote</button></header>' +
    '<div class="thread" aria-live="polite"><div class="message"><span class="avatar">✦</span><div class="bubble"><h3>Tell me what quotation you need.</h3>' +
    '<p>Describe a quotation or ask what’s included in a package from your published rate workbook.</p></div></div>' + chat +
    (quote && editable(quote) && quote.missing.length ? '<ul class="checklist" aria-label="Missing details">' + quote.missing.map(item => '<li>○ ' + escape(item) + '</li>').join('') + '</ul>' : '') +
    '</div>' + suggestions + (keys ? '<form id="compose" class="compose"><textarea class="message-box" name="message" aria-label="Message" maxlength="10000" placeholder="Describe the quotation or ask for a change…" required></textarea>' +
    '<div class="controls"><button type="button" data-action="attach">＋ Attach</button><input type="file" id="attachment" accept=".xlsx,.txt,.csv" hidden>' +
    '<button type="button" data-action="rate-picker">Published rates</button>' +
    (window.SpeechRecognition || window.webkitSpeechRecognition ? '<button type="button" data-action="mic" aria-label="Dictate a message">◉ Dictate</button>' : '') +
    '<button class="primary push" ' + (state.busy ? 'disabled' : '') + '>' + (state.busy ? 'Working…' : 'Send ↗') + '</button></div></form>' :
    '<p class="empty panel-body">The quotation is ' + escape(quote.status.toLowerCase()) + '.</p>') + '</section>';
}

function grant(quote, kind) {
  return state.access.find(row => row.quote_id === quote.id && row.user_id === state.user.id && row.kind === kind &&
    (row.status === 'Pending' || (row.status === 'Approved' && row.expires > Date.now())));
}

function preview(quote) {
  const heading = '<header class="panel-head"><h2>Live quotation preview</h2>' + (quote ? status(quote.status) : '') + '</header>';
  if (!quote) return '<section class="panel preview">' + heading + '<div class="panel-body"><p class="empty">Start a quotation to see the client, line items, and totals here.</p></div></section>';
  const {data, totals} = quote;
  const editableByUser = editable(quote);
  const isAdmin = state.user.role === 'admin';
  const pdf = grant(quote, 'pdf');
  const rows = data.items.map((item, index) => '<tr><td>' + escape(item.description) + '</td><td>' + item.quantity +
    '</td><td>' + money.format(item.rate) + '</td><td>' + money.format(totals.lines[index] / 100) + '</td></tr>').join('');
  const actions = [
    editableByUser ? '<button data-action="edit">Edit details</button><button class="primary" data-action="submit" ' + (quote.missing.length ? 'disabled title="Complete the missing fields"' : '') + '>Request approval</button>' : '',
    isAdmin && quote.status === 'In review' ? '<button data-action="review-changes">Request changes</button><button class="primary" data-action="review-approve">Approve quotation</button>' : '',
    quote.status === 'Approved' ? (isAdmin || pdf?.status === 'Approved' ?
      '<button class="primary" data-action="pdf">Download PDF</button>' :
      '<button data-request="pdf" ' + (pdf ? 'disabled' : '') + '>' + (pdf ? 'PDF request pending' : 'Request PDF download') + '</button>') : '',
    '<button class="quiet" data-action="duplicate">Copy to new draft</button>',
  ].join('');
  return '<section class="panel preview">' + heading + '<div class="panel-body"><article class="paper" data-watermark="' +
    escape(state.user.email) + ' · ' + escape(quote.number) + '"><div class="paper-top"><span class="paper-brand">P3Q</span><div class="paper-ref"><strong>QUOTATION</strong><br>' +
    escape(quote.number) + '</div></div><strong>' + escape(data.client || 'Client pending') + '</strong><p class="paper-address">' + escape(data.address) +
    '</p><table><thead><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="4">Line items pending</td></tr>') + '</tbody></table><div class="totals"><div><span>Subtotal</span><span>' +
    money.format(totals.subtotal / 100) + '</span></div><div><span>GST ' + (data.gst == null ? 'pending' : data.gst + '%') + '</span><span>' +
    money.format(totals.tax / 100) + '</span></div><div class="total"><span>Total</span><span>' + money.format(totals.total / 100) +
    '</span></div></div></article><dl class="terms">' + Object.entries(termLabels).map(([key, label]) =>
      '<div><dt class="muted">' + label + '</dt><dd>' + escape(data[key] || (key === 'notes' ? '—' : 'Pending')) + '</dd></div>').join('') +
    '</dl>' + (quote.review ? '<p class="review-note"><strong>Review note</strong> · ' + escape(quote.review) + '</p>' : '') +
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
      (user.role === 'employee' ? '<button data-user="' + user.id + '" data-active="' + !user.active + '">' + (user.active ? 'Disable' : 'Enable') + '</button>' : '') +
      (user.id !== state.user.id ? '<button data-remove-user="' + user.id + '">Remove</button>' : '');
    return '<div class="list-row"><div><strong>' + escape(user.name) + '</strong><p class="muted">' + escape(user.email) +
      ' · ' + role + accountStatus + '</p></div><div class="controls">' + actions + '</div></div>';
  }).join('');
  return '<div class="dashboard">' + panel('Rate workbook', '<p class="muted small">Upload an Excel workbook or maintain a rate sheet in the workspace.</p>',
    '<button class="primary" data-action="open-workbook">Manage workbook</button>') +
    panel('Quotations awaiting review', '<div class="rows">' + (reviews || '<p class="empty">No quotations are awaiting review.</p>') +
    '</div>') + '<div class="admin-grid">' + panel('Employees and administrators', '<div class="rows">' + users + '</div>') +
    panel('Invite an account', '<form id="invite-form" class="stack"><label>Full name<input name="name" maxlength="100" required></label>' +
      '<label>Work email<input type="email" name="email" maxlength="254" required></label>' +
      '<label>Role<select name="role"><option value="employee">Employee</option><option value="admin">Administrator</option></select></label>' +
      '<button class="primary">Create invitation</button></form>') + '</div></div>';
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
  return '<div class="dashboard rate-workbook">' + panel('Quotation rates', editor, '<span class="small muted">' + escape(label) + '</span>') +
    panel('Excel workbook library', library) + '</div>';
}

function updateRateWorkbook(data, sourceId = workbook.source?.id) {
  workbook.data = data;
  workbook.dirty = false;
  workbook.source = data.sources.find(item => item.id === sourceId) || data.sources[0] || null;
  workbook.sheet = workbook.source?.sheets[0]?.name || '';
  workbook.preview = null;
}

function markRateDirty() {
  workbook.dirty = true;
  const message = document.querySelector('#rate-dirty');
  if (message) message.textContent = 'Unsaved changes';
}

async function ratePicker() {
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
  const [quotes, access, activity, reviews, users] = await Promise.all([
    api('/quotes?q=' + encodeURIComponent(state.query)), api('/access'), api('/activity'),
    admin ? api('/admin/reviews') : [], admin ? api('/admin/users') : [],
  ]);
  Object.assign(state, {quotes, access, activity, reviews, users});
}

async function openQuote(id, pane = 'chat') {
  state.quote = await api('/quotes/' + id);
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

async function createQuote(source) {
  state.quote = await api('/quotes', {method: 'POST', data: {source}});
  state.query = '';
  state.pane = 'chat';
  await refresh();
  render();
}

async function send(message) {
  if (state.busy) return;
  state.busy = true;
  try {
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
    '"></label><button type="button" data-action="remove-item" aria-label="Remove item">×</button></div>';
}

function edit() {
  const quote = state.quote;
  const fields = [['client','Client'], ['address','Address'], ['delivery','Delivery'], ['validity','Validity'], ['payment','Payment']];
  const form = modal('Edit quotation', '<div class="editor-grid">' + fields.map(([key, title]) =>
    '<label>' + title + '<input name="' + key + '" value="' + escape(quote.data[key]) + '" maxlength="240"></label>').join('') +
    '<label>GST (%)<input name="gst" type="number" min="0" max="100" step=".01" value="' + escape(quote.data.gst) + '"></label></div>' +
    '<label>Notes<textarea maxlength="1200" name="notes">' + escape(quote.data.notes) + '</textarea></label><h3>Line items</h3>' +
    '<div class="stack" id="editor-items">' + quote.data.items.map(itemRow).join('') + '</div><div><button type="button" data-action="add-item">＋ Add item</button></div>', 'Save details');
  form.handleSubmit = async () => {
    const values = Object.fromEntries(new FormData(form));
    const data = Object.fromEntries([...fields, ['notes']].map(([key]) => [key, values[key]]));
    data.gst = values.gst === '' ? null : Number(values.gst);
    data.items = [...form.querySelectorAll('.item-fields')].map(row =>
      Object.fromEntries([...row.querySelectorAll('input')].map(input => [input.name, input.value])));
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
    if (state.view === 'workbook' && workbook.dirty && !confirm('Leave the rate workbook without saving your changes?')) return;
    if (state.view === 'workbook') workbook.dirty = false;
    setView(view);
    await refresh();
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
    updateRateWorkbook(await api('/admin/rate-workbook'));
    setView('workbook');
    return render();
  }
  if (action === 'rate-picker') return ratePicker();
  if (action === 'rate-upload') return document.querySelector('#rate-upload-file').click();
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
  if (action === 'new') return createQuote();
  if (action === 'duplicate') return createQuote(state.quote.id);
  if (action === 'edit') return edit();
  if (action === 'menu') {
    state.menu = !state.menu;
    document.querySelector('.shell').dataset.menu = state.menu ? 'open' : 'closed';
    return;
  }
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
  if (action === 'pdf') {
    const result = await fetch('/api/quotes/' + state.quote.id + '/pdf');
    if (!result.ok) throw new Error((await result.json()).error);
    const url = URL.createObjectURL(await result.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = state.quote.number + '.pdf';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  if (['admin', 'workbook'].includes(view) && state.user.role !== 'admin') view = 'quotes';
  setView(view, {replace: true});
  await refresh();
  if (view === 'workbook') updateRateWorkbook(await api('/admin/rate-workbook'));
  if (view === 'quotes' && !state.quote && state.quotes.length) state.quote = await api('/quotes/' + state.quotes[0].id);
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
