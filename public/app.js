const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const state = {user: null, quotes: [], quote: null, view: 'quotes', pane: 'chat', menu: false, query: '', busy: false, access: [], activity: [], reviews: [], users: []};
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
  const admin = location.pathname === '/admin/login';
  const mode = new URLSearchParams(location.search).get('mode');
  const setup = admin && mode === 'setup';
  const activate = !admin && mode === 'activate';
  const title = setup ? 'Set up administrator' : activate ? 'Activate employee account' : admin ? 'Administrator sign in' : 'Employee sign in';
  app.innerHTML = '<main class="auth"><section class="auth-card">' + brand() +
    '<div><h1>' + title + '</h1><p>Sign in to the P3Q quotation workspace.</p></div>' +
    '<form id="auth-form" data-action="' + (setup ? 'setup' : activate ? 'activate' : 'login/' + (admin ? 'admin' : 'employee')) + '">' +
    (setup ? '<label>Name<input name="name" autocomplete="name" required maxlength="100"></label>' : '') +
    (!activate ? '<label>Email<input name="email" type="email" autocomplete="username" required maxlength="254"></label>' : '') +
    (setup || activate ? '<label>' + (setup ? 'Setup code' : 'Invitation code') + '<input name="token" autocomplete="off" required maxlength="100"></label>' : '') +
    '<label>Password<input name="password" type="password" autocomplete="' + (setup || activate ? 'new-password" minlength="14' : 'current-password') + '" maxlength="128" required></label>' +
    '<button class="primary">' + (setup || activate ? 'Create password' : 'Sign in') + '</button></form>' +
    '<div class="auth-links">' + (admin ? '<a href="/login">Employee sign in</a>' : '<a href="/admin/login">Administrator sign in</a><a href="/login?mode=activate">Activate invitation</a>') +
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
  const titles = {quotes: 'Quotation Workspace', permissions: 'Permissions', activity: 'Activity log', admin: 'Administration'};
  const subtitles = {quotes: 'Build, review, and approve quotations with the company assistant.', permissions: 'Review access requests and current grants.', activity: 'Quotation, account, and access events.', admin: 'Review quotations and manage employee accounts.'};
  app.innerHTML = '<div class="shell" data-menu="' + (state.menu ? 'open' : 'closed') + '"><aside class="sidebar">' + brand() +
    '<nav class="nav" aria-label="Main">' + navItem('quotes', '▤', 'Quotations') + navItem('permissions', '◈', 'Permissions', admin ? pending : 0) +
    navItem('activity', '↝', 'Activity log') + (admin ? navItem('admin', '⚙', 'Admin', state.reviews.length) : '') + '</nav>' +
    '<div class="profile"><div class="identity"><span class="avatar">' + escape(initials(user.name)) + '</span><div><strong class="small">' + escape(user.name) +
    '</strong><span class="small muted">' + (admin ? 'Administrator' : 'Employee') + '</span></div></div><button class="quiet" data-action="logout">Sign out</button></div></aside>' +
    '<main class="main"><header class="topbar"><div class="heading"><button class="mobile-menu quiet icon-button" data-action="menu" aria-label="Toggle menu">☰</button>' +
    '<span class="heading-icon" aria-hidden="true">▤</span><div><h1>' + titles[state.view] + '</h1><p>' + subtitles[state.view] +
    '</p></div></div>' + (state.view === 'quotes' ? '<span class="watermark-badge">● &nbsp; Watermarked previews</span>' : '') + '</header>' +
    (state.view === 'quotes' ? workspace() : state.view === 'permissions' ? permissions() : state.view === 'activity' ? activity() : administration()) +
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
      (message.source ? '<span class="small muted">' + (message.source === 'local' ? 'Local extraction' : escape({nvidia:'Nemotron', gemini:'Gemini', xai:'Grok', groq:'Groq'}[message.source])) + '</span>' : '') +
      '</div></div>';
  }).join('');
  const keys = !quote || editable(quote);
  const suggestions = quote && editable(quote) && !quote.data.payment ?
    '<div class="controls suggestions"><button data-suggestion="Payment terms: 50% advance, 50% before dispatch">50% advance</button><button data-suggestion="Payment terms: Net 30 days">Net 30 days</button></div>' : '';
  return '<section class="panel chat"><header class="panel-head"><div><h2>Quotation Assistant</h2><span class="small muted">' +
    (quote ? escape(quote.number) + ' · Auto-save on' : 'New conversation') +
    '</span></div><button class="primary" data-action="new">＋ New quote</button></header>' +
    '<div class="thread" aria-live="polite"><div class="message"><span class="avatar">✦</span><div class="bubble"><h3>Tell me what quotation you need.</h3>' +
    '<p>Include the client, line items, rates, GST, delivery, validity, and payment terms.</p></div></div>' + chat +
    (quote && editable(quote) && quote.missing.length ? '<ul class="checklist" aria-label="Missing details">' + quote.missing.map(item => '<li>○ ' + escape(item) + '</li>').join('') + '</ul>' : '') +
    '</div>' + suggestions + (keys ? '<form id="compose" class="compose"><textarea class="message-box" name="message" aria-label="Message" maxlength="10000" placeholder="Describe the quotation or ask for a change…" required></textarea>' +
    '<div class="controls"><button type="button" data-action="attach">＋ Attach</button><input type="file" id="attachment" accept=".xlsx,.txt,.csv" hidden>' +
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
  const users = state.users.map(user => '<div class="list-row"><div><strong>' + escape(user.name) + '</strong><p class="muted">' + escape(user.email) +
    ' · ' + (user.role === 'admin' ? 'Administrator' : !user.active ? 'Disabled' : user.activated ? 'Employee' : 'Invitation pending') + '</p></div>' +
    (user.role === 'employee' ? '<button data-user="' + user.id + '" data-active="' + !user.active + '">' + (user.active ? 'Disable' : 'Enable') + '</button>' : '') + '</div>').join('');
  return '<div class="dashboard">' + panel('Quotations awaiting review', '<div class="rows">' + (reviews || '<p class="empty">No quotations are awaiting review.</p>') +
    '</div>') + '<div class="admin-grid">' + panel('Employees and administrators', '<div class="rows">' + users + '</div>') +
    panel('Invite employee', '<form id="invite-form" class="stack"><label>Full name<input name="name" maxlength="100" required></label>' +
      '<label>Work email<input type="email" name="email" maxlength="254" required></label><button class="primary">Create invitation</button></form>') + '</div></div>';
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
  Object.assign(state, {view: 'quotes', pane, menu: false});
  render();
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
  const {action, view, pane, quote, suggestion, request, access, decision, user, active} = button.dataset;
  if (view) {
    Object.assign(state, {view, menu: false});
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
      state.user = await api('/' + form.dataset.action, {method: 'POST', data: values});
      history.replaceState({}, '', '/');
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
      modal('Employee invitation', '<p class="small muted">Share this one-time code privately. It expires in 24 hours.</p>' +
        '<label>Activation code<input readonly value="' + escape(result.invite) + '"></label><a href="/login?mode=activate" target="_blank" rel="noopener">Employee activation page</a>');
    }
  } catch (error) {
    toast(error.message);
  } finally {
    if (submit) submit.disabled = false;
  }
});

app.addEventListener('change', async event => {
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

async function loadWorkspace() {
  await refresh();
  if (state.quotes.length) await openQuote(state.quotes[0].id);
  else render();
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
    if (changed && state.view !== 'quotes' && !document.querySelector('dialog[open]') && !document.querySelector('form:focus-within')) render();
  } catch {
    // Polling is best effort. Active requests display their own errors.
  }
}, 20_000);
start();
