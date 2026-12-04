'use strict';
const $ = (id) => document.getElementById(id);
const api = window.agent;

let current = null;
let editing = false;
let activeTab = 'status';
let historyFilter = 'all';

// ── helpers ──────────────────────────────────────────────────────────────────
function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'onclick') e.onclick = v;
    else if (k === 'title') e.title = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c instanceof Node ? c : String(c));
  return e;
}

function showMsg(box, kind, text) {
  box.className = 'msg ' + kind;
  box.textContent = text;
  box.hidden = !text;
}

const fmtTime = (t) => (t ? new Date(t).toLocaleTimeString() : '—');
const fmtDateTime = (t) => (t ? new Date(t).toLocaleString() : '—');
const SOURCE = { backend: 'Order', test: 'Test print', retry: 'Retry' };

function ago(t) {
  if (!t) return '—';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(t).toLocaleDateString();
}

async function withBusy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = label;
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
}

function emptyRow(cols, text) {
  return el('tr', { class: 'empty' }, el('td', { colspan: String(cols) }, text));
}

// ── tabs ─────────────────────────────────────────────────────────────────────
function setTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== 'tab-' + tab; });
  if (tab === 'history') loadHistory();
  if (tab === 'support') loadLog();
}
document.querySelectorAll('.tab').forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });
api.onTab((t) => { if (current && current.config) { editing = false; render(current); setTab(t); } });

// ── render ───────────────────────────────────────────────────────────────────
function render(s) {
  current = s;
  $('version').textContent = 'v' + s.version + (s.config ? ' · Store ' + s.config.storeId : '');
  const configured = !!s.config;
  const inSetup = !configured || editing;
  $('setup').hidden = !inSetup;
  $('main').hidden = inSetup;
  $('btnCancel').hidden = !configured;
  $('headerStatus').hidden = !configured;
  $('hdot').className = 'dot ' + s.status;
  $('hlabel').textContent = s.statusLabel;

  const q = s.queue.length;
  $('queueBadge').hidden = !q;
  $('queueBadge').textContent = q;

  if (inSetup) return;
  renderStatus(s);
  renderQueue(s);
  renderPrinters(s);
  if (activeTab === 'history') loadHistory();
}

function renderStatus(s) {
  $('dot').className = 'dot ' + s.status;
  $('statusLabel').textContent = s.statusLabel;
  $('lastError').hidden = !(s.lastError && s.status !== 'connected');
  $('lastError').textContent = s.lastError || '';
  $('sStore').textContent = s.config.storeId;
  $('sBackend').textContent = s.config.backendUrl;
  $('autostart').checked = s.autostart;

  $('stToday').textContent = s.stats.today;
  $('stTodayFailed').textContent = s.stats.todayFailed;
  $('stQueue').textContent = s.queue.length;
  $('stLast').textContent = ago(s.stats.lastJobAt);
  $('queueWarn').hidden = !s.queue.length;
  $('queueWarn').textContent = s.queue.length
    ? `${s.queue.length} job(s) failed to print and are waiting in "Failed jobs". Fix the printer, then retry them.`
    : '';

  renderBackendCheck(s.backendCheck);

  const ul = $('recentJobs');
  ul.textContent = '';
  if (!s.recentJobs.length) ul.append(el('li', { class: 'empty' }, 'No print jobs yet.'));
  for (const j of s.recentJobs) {
    ul.append(el('li', {},
      el('span', { class: j.ok ? 'okc' : 'badc' }, j.ok ? '✓' : '✗'),
      el('span', { class: 'muted' }, fmtTime(j.time)),
      el('span', {}, `${j.jobId || '?'} → ${j.host}:${j.port}` + (j.source !== 'backend' ? ` (${SOURCE[j.source] || j.source})` : '') + (j.ok ? '' : ` — ${j.error}`)),
    ));
  }
}

function renderBackendCheck(check) {
  const ul = $('backendSteps');
  if (!check) return;
  ul.textContent = '';
  for (const st of check.steps) {
    ul.append(el('li', {},
      el('span', { class: 'dot ' + (st.ok ? 'ok' : 'bad') }),
      el('span', {}, st.name + (st.ms != null ? ` (${st.ms} ms)` : '')),
      el('span', { class: 'detail' }, st.detail || ''),
    ));
  }
  ul.append(el('li', { class: 'muted small' }, `Checked ${fmtDateTime(check.checkedAt)}`));
}

function renderQueue(s) {
  const tb = $('queueBody');
  tb.textContent = '';
  $('btnRetryAll').disabled = !s.queue.length || s.retrying;
  $('btnRetryAll').textContent = s.retrying ? 'Retrying…' : 'Retry all';
  $('btnClearQueue').disabled = !s.queue.length || s.retrying;
  if (!s.queue.length) { tb.append(emptyRow(6, 'No failed jobs 🎉')); return; }
  for (const item of s.queue) {
    const retryBtn = el('button', { class: 'small' }, 'Retry');
    retryBtn.disabled = s.retrying;
    retryBtn.onclick = () => withBusy(retryBtn, '…', async () => {
      const r = await api.retryJob(item.id);
      showMsg($('queueMsg'), r.ok ? 'ok' : 'err', r.ok ? `Job ${item.jobId} printed ✓` : `Job ${item.jobId} still failing: ${r.error}`);
    });
    const removeBtn = el('button', { class: 'small danger', title: 'Remove without printing' }, 'Remove');
    removeBtn.onclick = async () => {
      if (confirm(`Remove job ${item.jobId} without printing it?`)) await api.removeJob(item.id);
    };
    tb.append(el('tr', {},
      el('td', {}, fmtDateTime(item.createdAt)),
      el('td', { class: 'mono' }, item.jobId || '?'),
      el('td', { class: 'mono' }, `${item.host}:${item.port}`),
      el('td', {}, item.attempts),
      el('td', { class: 'err' }, item.lastError || ''),
      el('td', { class: 'actions' }, retryBtn, removeBtn),
    ));
  }
}

function renderPrinters(s) {
  const tb = $('printersBody');
  tb.textContent = '';
  if (!s.printers.length) { tb.append(emptyRow(5, 'No printers yet — they appear after the first print job, or add one below.')); return; }
  for (const p of s.printers) {
    const c = p.check;
    const checkBtn = el('button', { class: 'small secondary' }, 'Check');
    checkBtn.onclick = () => withBusy(checkBtn, '…', () => api.checkPrinter(p.host, p.port));
    const testBtn = el('button', { class: 'small secondary' }, 'Test print');
    testBtn.onclick = () => withBusy(testBtn, '…', async () => {
      const r = await api.testPrint(p.host, p.port);
      if (!r.ok) alert(`Test print to ${p.host}:${p.port} failed:\n${r.error}`);
    });
    const rmBtn = el('button', { class: 'small danger' }, '✕');
    rmBtn.title = 'Remove from list';
    rmBtn.onclick = () => { if (confirm(`Remove ${p.host}:${p.port} from the list?`)) api.removePrinter(p.host, p.port); };
    tb.append(el('tr', {},
      el('td', {}, el('span', { class: 'dot ' + (c ? (c.ok ? 'ok' : 'bad') : '') })),
      el('td', { class: 'mono' }, `${p.host}:${p.port}`),
      el('td', {}, c ? (c.ok ? `Online${c.ms != null ? ` (${c.ms} ms)` : ''}` : c.error) : 'Not checked',
        c ? el('div', { class: 'muted' }, ago(c.checkedAt)) : null),
      el('td', {}, p.lastSeen ? ago(p.lastSeen) : (p.source === 'manual' ? 'Added manually' : '—')),
      el('td', { class: 'actions' }, checkBtn, testBtn, rmBtn),
    ));
  }
}

// ── history ──────────────────────────────────────────────────────────────────
async function loadHistory() {
  const rows = await api.getHistory(historyFilter);
  const tb = $('historyBody');
  tb.textContent = '';
  $('historyCount').textContent = `${rows.length}${rows.length >= 1000 ? '+' : ''} job(s)`;
  if (!rows.length) { tb.append(emptyRow(6, 'No jobs.')); return; }
  for (const h of rows) {
    tb.append(el('tr', {},
      el('td', { class: h.ok ? 'okc' : 'badc' }, h.ok ? '✓' : '✗'),
      el('td', {}, fmtDateTime(h.time)),
      el('td', { class: 'mono' }, h.jobId || '?'),
      el('td', { class: 'mono' }, `${h.host}:${h.port}`),
      el('td', {}, SOURCE[h.source] || h.source || ''),
      el('td', { class: 'err' }, h.error || ''),
    ));
  }
}
document.querySelectorAll('.seg button').forEach((b) => {
  b.onclick = () => {
    historyFilter = b.dataset.filter;
    document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('active', x === b));
    loadHistory();
  };
});
$('btnRefreshHistory').onclick = loadHistory;
$('btnClearHistory').onclick = async () => {
  if (!confirm('Clear the entire print job history? This cannot be undone.\n\nTip: export logs first if you may need them.')) return;
  await api.clearHistory();
  loadHistory();
};

// ── logs / support ───────────────────────────────────────────────────────────
async function loadLog() {
  const view = $('logView');
  view.textContent = (await api.tailLog()) || '(log is empty)';
  view.scrollTop = view.scrollHeight;
}
$('btnRefreshLog').onclick = loadLog;
$('btnOpenLog').onclick = () => api.openLog();
$('btnClearLog').onclick = async () => {
  if (!confirm('Clear the activity log? This cannot be undone.\n\nTip: export logs first if you may need them.')) return;
  await api.clearLog();
  loadLog();
};
$('btnExport').onclick = () => withBusy($('btnExport'), 'Preparing…', async () => {
  const r = await api.exportLogs();
  if (r.canceled) return;
  showMsg($('exportMsg'), r.ok ? 'ok' : 'err', r.ok ? `Saved: ${r.path}\nSend this file to your support team.` : 'Export failed: ' + r.error);
  loadLog();
});

// ── setup ────────────────────────────────────────────────────────────────────
function fillForm() {
  const cfg = current.config;
  $('backendUrl').value = cfg ? cfg.backendUrl : current.defaults.backendUrl;
  $('storeId').value = cfg ? cfg.storeId : '';
  $('setupMsg').hidden = true;
}
$('btnTest').onclick = () => withBusy($('btnTest'), 'Testing…', async () => {
  const r = await api.testConnection($('backendUrl').value);
  showMsg($('setupMsg'), r.ok ? 'ok' : 'err', r.ok ? 'Backend reachable ✓' : 'Could not connect: ' + r.error);
});
$('btnSave').onclick = async () => {
  const r = await api.saveConfig({ backendUrl: $('backendUrl').value, storeId: $('storeId').value });
  if (!r.ok) return showMsg($('setupMsg'), 'err', r.errors.join('\n'));
  editing = false;
  render(await api.getState());
  setTab('status');
  if (r.warnings && r.warnings.length) alert(r.warnings.join('\n'));
};
$('btnCancel').onclick = () => { editing = false; render(current); };

// ── status actions ───────────────────────────────────────────────────────────
$('btnEdit').onclick = () => { editing = true; fillForm(); render(current); };
$('btnReconnect').onclick = () => api.reconnect();
$('btnHide').onclick = () => api.hide();
$('autostart').onchange = (e) => api.setAutostart(e.target.checked);
$('btnCheckBackend').onclick = () => withBusy($('btnCheckBackend'), 'Checking…', () => api.checkBackend());

// ── printers actions ─────────────────────────────────────────────────────────
const tpTarget = () => [$('tpHost').value.trim(), Number($('tpPort').value) || 9100];
$('btnCheckAll').onclick = () => withBusy($('btnCheckAll'), 'Checking…', () => api.checkAllPrinters());
$('btnCheckPrinter').onclick = () => withBusy($('btnCheckPrinter'), 'Checking…', async () => {
  const [h, p] = tpTarget();
  const r = await api.checkPrinter(h, p);
  showMsg($('tpMsg'), r.ok ? 'ok' : 'err', r.ok ? `Printer reachable ✓ (${r.ms} ms) — nothing was printed.` : 'Not reachable: ' + r.error);
});
$('btnTestPrint').onclick = () => withBusy($('btnTestPrint'), 'Printing…', async () => {
  const [h, p] = tpTarget();
  const r = await api.testPrint(h, p);
  showMsg($('tpMsg'), r.ok ? 'ok' : 'err', r.ok ? 'Test page sent to printer ✓' : 'Failed: ' + r.error);
});
$('btnAddPrinter').onclick = async () => {
  const [h, p] = tpTarget();
  const r = await api.addPrinter(h, p);
  showMsg($('tpMsg'), r.ok ? 'ok' : 'err', r.ok ? `${h}:${p} added to the list.` : r.error);
};

// ── queue actions ────────────────────────────────────────────────────────────
$('btnRetryAll').onclick = async () => {
  const r = await api.retryAll();
  if (r.error) return showMsg($('queueMsg'), 'warn', r.error);
  showMsg($('queueMsg'), r.failed ? 'warn' : 'ok',
    `${r.printed} printed` + (r.failed ? `, ${r.failed} still failing — check the printer and try again.` : ' ✓'));
};
$('btnClearQueue').onclick = async () => {
  if (!confirm('Remove ALL failed jobs without printing them?')) return;
  await api.clearQueue();
  showMsg($('queueMsg'), 'ok', 'Queue cleared.');
};

// ── init ─────────────────────────────────────────────────────────────────────
api.onState(render);
api.getState().then((s) => { current = s; fillForm(); render(s); });
setInterval(() => { if (current && current.config && !editing) renderStatus(current); }, 30000); // refresh "x ago" labels
