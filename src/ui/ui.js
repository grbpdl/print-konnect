'use strict';
const $ = (id) => document.getElementById(id);
let current = null;
let editing = false;

function showMsg(el, kind, text) {
  el.className = 'msg ' + kind;
  el.textContent = text;
  el.hidden = !text;
}

function render(s) {
  current = s;
  $('version').textContent = 'v' + s.version;
  const configured = !!s.config;
  const inSetup = !configured || editing;
  $('setup').hidden = !inSetup;
  $('status').hidden = inSetup;
  $('btnCancel').hidden = !configured;

  if (!inSetup) {
    $('dot').className = 'dot ' + s.status;
    $('statusLabel').textContent = s.statusLabel;
    $('lastError').hidden = !(s.lastError && s.status !== 'connected');
    $('lastError').textContent = s.lastError || '';
    $('sStore').textContent = s.config.storeId;
    $('sBackend').textContent = s.config.backendUrl;
    $('autostart').checked = s.autostart;
    renderJobs(s.jobs);
  }
}

function renderJobs(jobs) {
  const ul = $('jobs');
  ul.textContent = '';
  if (!jobs.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No print jobs yet.';
    ul.appendChild(li);
    return;
  }
  for (const j of jobs) {
    const li = document.createElement('li');
    const mark = document.createElement('span');
    mark.className = j.ok ? 'ok' : 'bad';
    mark.textContent = j.ok ? '✓' : '✗';
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = new Date(j.time).toLocaleTimeString();
    const info = document.createElement('span');
    info.textContent = `${j.jobId || '?'} → ${j.printer}` + (j.ok ? '' : ` — ${j.error}`);
    li.append(mark, time, info);
    ul.appendChild(li);
  }
}

function fillForm() {
  const cfg = current.config;
  $('backendUrl').value = cfg ? cfg.backendUrl : current.defaults.backendUrl;
  $('storeId').value = cfg ? cfg.storeId : '';
  $('setupMsg').hidden = true;
}

// ── Setup actions ──
$('btnTest').onclick = async () => {
  const btn = $('btnTest');
  btn.disabled = true; btn.textContent = 'Testing…';
  const r = await window.agent.testConnection($('backendUrl').value);
  btn.disabled = false; btn.textContent = 'Test connection';
  showMsg($('setupMsg'), r.ok ? 'ok' : 'err', r.ok ? 'Backend reachable ✓' : 'Could not connect: ' + r.error);
};

$('btnSave').onclick = async () => {
  const r = await window.agent.saveConfig({ backendUrl: $('backendUrl').value, storeId: $('storeId').value });
  if (!r.ok) return showMsg($('setupMsg'), 'err', r.errors.join('\n'));
  editing = false;
  render(await window.agent.getState());
  if (r.warnings && r.warnings.length) alert(r.warnings.join('\n'));
};

$('btnCancel').onclick = () => { editing = false; render(current); };

// ── Status actions ──
$('btnEdit').onclick = () => { editing = true; fillForm(); render(current); };
$('btnReconnect').onclick = () => window.agent.reconnect();
$('btnLog').onclick = () => window.agent.openLog();
$('btnHide').onclick = () => window.agent.hide();
$('autostart').onchange = (e) => window.agent.setAutostart(e.target.checked);

$('btnTestPrint').onclick = async () => {
  const btn = $('btnTestPrint');
  btn.disabled = true;
  const r = await window.agent.testPrint($('tpHost').value, $('tpPort').value);
  btn.disabled = false;
  showMsg($('tpMsg'), r.ok ? 'ok' : 'err', r.ok ? 'Sent to printer ✓' : 'Failed: ' + r.error);
};

// ── Init ──
window.agent.onState(render);
window.agent.getState().then((s) => { current = s; fillForm(); render(s); });
