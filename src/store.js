'use strict';
/**
 * Local persistence for:
 *  - history  : every print job (audit trail)        → history.jsonl (append-only, trimmed)
 *  - queue    : failed backend jobs kept for retry   → queue.json   (includes job content)
 *  - printers : printers seen in jobs or added by hand → printers.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_HISTORY = 5000;
const MAX_QUEUE = 200;

let dir = null;
let history = [];   // oldest → newest
let queue = [];     // oldest → newest
let printers = [];  // { host, port, name, source, lastSeen }

const file = (name) => path.join(dir, name);

function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch (_) { return fallback; }
}

function writeJson(name, data) {
  const tmp = file(name) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file(name));
}

function init(dataDir) {
  dir = dataDir;
  fs.mkdirSync(dir, { recursive: true });

  try {
    history = fs.readFileSync(file('history.jsonl'), 'utf8')
      .split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
      .filter(Boolean);
  } catch (_) { history = []; }
  if (history.length > MAX_HISTORY) {
    history = history.slice(-MAX_HISTORY);
    rewriteHistory();
  }

  queue = readJson('queue.json', []);
  printers = readJson('printers.json', []);
}

const newId = () => crypto.randomBytes(6).toString('hex');

// ── History ──────────────────────────────────────────────────────────────────
function rewriteHistory() {
  fs.writeFileSync(file('history.jsonl'), history.map((h) => JSON.stringify(h)).join('\n') + (history.length ? '\n' : ''));
}

/** rec: { jobId, host, port, ok, error, time, source } */
function addHistory(rec) {
  const entry = { id: newId(), ...rec };
  history.push(entry);
  try { fs.appendFileSync(file('history.jsonl'), JSON.stringify(entry) + '\n'); } catch (_) { /* ignore */ }
  if (history.length > MAX_HISTORY + 500) { history = history.slice(-MAX_HISTORY); rewriteHistory(); }
  return entry;
}

/** filter: 'all' | 'failed' | 'today'; returns newest first. */
function getHistory(filter = 'all', limit = 500) {
  let list = history;
  if (filter === 'failed') list = list.filter((h) => !h.ok);
  if (filter === 'today') {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    list = list.filter((h) => h.time >= start.getTime());
  }
  return list.slice(-limit).reverse();
}

function historyStats() {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const today = history.filter((h) => h.time >= start.getTime());
  return {
    total: history.length,
    today: today.length,
    todayFailed: today.filter((h) => !h.ok).length,
    lastJobAt: history.length ? history[history.length - 1].time : null,
  };
}

function clearHistory() {
  history = [];
  rewriteHistory();
}

// ── Failed-job queue ─────────────────────────────────────────────────────────
function toBase64(content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'binary');
  return buf.toString('base64');
}

/** Add a failed backend job so it can be retried manually. */
function enqueue({ jobId, host, port, content, error, time }) {
  const existing = queue.find((q) => q.jobId && q.jobId === jobId);
  if (existing) {
    existing.lastError = error; existing.lastTriedAt = time; existing.attempts += 1;
  } else {
    queue.push({
      id: newId(), jobId, host, port, error, lastError: error,
      createdAt: time, lastTriedAt: time, attempts: 1,
      contentB64: toBase64(content),
    });
    if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  }
  writeJson('queue.json', queue);
}

function getQueueItem(id) { return queue.find((q) => q.id === id) || null; }

/** Queue for the UI (no job content), newest first. */
function getQueue() {
  return queue.map(({ contentB64, ...rest }) => ({ ...rest, bytes: Math.floor((contentB64.length * 3) / 4) })).reverse();
}

function markRetryFailed(id, error) {
  const q = getQueueItem(id);
  if (!q) return;
  q.attempts += 1; q.lastError = error; q.lastTriedAt = Date.now();
  writeJson('queue.json', queue);
}

function removeFromQueue(id) {
  queue = queue.filter((q) => q.id !== id);
  writeJson('queue.json', queue);
}

function clearQueue() {
  queue = [];
  writeJson('queue.json', queue);
}

const queueCount = () => queue.length;
const queueIds = () => queue.map((q) => q.id);

// ── Printers ─────────────────────────────────────────────────────────────────
function rememberPrinter(host, port, source = 'job') {
  port = Number(port) || 9100;
  let p = printers.find((x) => x.host === host && x.port === port);
  if (!p) {
    p = { host, port, name: '', source };
    printers.push(p);
  }
  if (source === 'job') p.lastSeen = Date.now();
  writeJson('printers.json', printers);
  return p;
}

function removePrinter(host, port) {
  printers = printers.filter((x) => !(x.host === host && x.port === Number(port)));
  writeJson('printers.json', printers);
}

const getPrinters = () => printers.slice();

module.exports = {
  init,
  addHistory, getHistory, historyStats, clearHistory,
  enqueue, getQueue, getQueueItem, markRetryFailed, removeFromQueue, clearQueue, queueCount, queueIds,
  rememberPrinter, removePrinter, getPrinters,
  files: () => ({ history: file('history.jsonl'), queue: file('queue.json'), printers: file('printers.json') }),
};
