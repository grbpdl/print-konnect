'use strict';
/**
 * Print agent core — ported from runner.js.
 * Connects to the backend over socket.io, joins the store room and forwards
 * `print:job` payloads to network printers over raw TCP (port 9100 by default).
 */
const EventEmitter = require('events');
const net = require('net');
const dns = require('dns').promises;
const { io } = require('socket.io-client');
const log = require('./logger');

const SOCKET_OPTS = {
  reconnection: true,
  reconnectionDelay: 2000,
  reconnectionDelayMax: 30000,
  transports: ['websocket'],
};

/** Send raw bytes to a printer. Resolves on success, rejects with an Error. */
function tcpPrint(host, port, content) {
  return new Promise((resolve, reject) => {
    const sock = new net.Socket();
    let failed = null;
    sock.setTimeout(5000);
    sock.connect(port, host, () => {
      sock.setTimeout(0);
      const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'binary');
      sock.write(data, () => sock.end());
    });
    sock.on('error', (err) => { failed = err; sock.destroy(); });
    sock.on('timeout', () => { failed = Object.assign(new Error('TCP timeout'), { code: 'PRINT_TIMEOUT' }); sock.destroy(); });
    sock.on('close', () => (failed ? reject(failed) : resolve()));
  });
}

class Agent extends EventEmitter {
  constructor() {
    super();
    this.socket = null;
    this.config = null;
    this.status = 'idle'; // idle | connecting | connected | disconnected | error
    this.lastError = null;
  }

  _setStatus(status, error = null) {
    this.status = status;
    this.lastError = error;
    this.emit('status', { status, error });
  }

  start(config) {
    this.stop();
    this.config = config;
    const { backendUrl, storeId } = config;
    log.info(`Connecting to ${backendUrl} (store ${storeId})`);
    this._setStatus('connecting');

    const socket = io(backendUrl, SOCKET_OPTS);
    this.socket = socket;

    socket.on('connect', () => {
      log.info(`Connected (${socket.id}) — join:store ${storeId}`);
      socket.emit('join:store', { storeId });
      this._setStatus('connected');
    });
    socket.on('disconnect', (reason) => {
      log.warn(`Disconnected: ${reason} — reconnecting...`);
      this._setStatus('disconnected', reason);
    });
    socket.on('connect_error', (err) => {
      log.error(`Connection error: ${err.message}`);
      this._setStatus('error', err.message);
    });
    socket.on('print:job', (job) => this._handleJob(job));
  }

  stop() {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this._setStatus('idle');
  }

  restart() {
    if (this.config) this.start(this.config);
  }

  async _handleJob(job) {
    const { jobId, printerIp, printerPort, content } = job || {};
    if (!printerIp || !content) {
      log.error(`job ${jobId} — missing fields, skipping`);
      this.emit('job', { jobId, host: printerIp || '?', port: printerPort || 9100, ok: false, error: 'Missing printerIp or content', time: Date.now(), source: 'backend', content: null });
      return;
    }
    const port = printerPort != null ? Number(printerPort) : 9100;
    await this.print({ jobId, host: printerIp, port, content, source: 'backend' });
  }

  /**
   * Print and report the result as a `job` event. Returns { ok, error }.
   * source: 'backend' | 'test' | 'retry'
   */
  async print({ jobId, host, port, content, source = 'backend' }) {
    const printer = `${host}:${port}`;
    log.info(`job ${jobId} [${source}] → ${printer}`);
    try {
      await tcpPrint(host, port, content);
      log.info(`job ${jobId} → delivered to ${printer}`);
      this.emit('job', { jobId, host, port, ok: true, time: Date.now(), source, content });
      return { ok: true };
    } catch (err) {
      const error = friendlyNetError(err);
      log.error(`job ${jobId} → ${printer} failed: ${err.message} — ${error}`);
      this.emit('job', { jobId, host, port, ok: false, error, time: Date.now(), source, content });
      return { ok: false, error };
    }
  }
}

/** Check a printer is reachable on its TCP port without printing anything. */
function probePrinter(host, port = 9100, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = new net.Socket();
    const done = (r) => { sock.destroy(); resolve(r); };
    sock.setTimeout(timeoutMs);
    sock.connect(Number(port), host, () => done({ ok: true, ms: Date.now() - t0 }));
    sock.on('timeout', () => done({ ok: false, error: 'No response (printer off, wrong IP, or different network)' }));
    sock.on('error', (err) => done({ ok: false, error: friendlyNetError(err) }));
  });
}

function friendlyNetError(err) {
  switch (err.code) {
    case 'ECONNREFUSED': return 'Connection refused (device is on, but not accepting prints on this port)';
    case 'EHOSTUNREACH': return 'Host unreachable (printer off or not on this network)';
    case 'ENETUNREACH': return 'Network unreachable (this computer has no network)';
    case 'ENOTFOUND': return 'Address not found (DNS lookup failed)';
    case 'ETIMEDOUT': return 'Timed out';
    case 'ECONNRESET': return 'Printer closed the connection (busy, out of paper, or error)';
    case 'PRINT_TIMEOUT': return 'No response (printer off, wrong IP, or different network)';
    default: return err.message;
  }
}

/** Step-by-step network check for the backend: DNS → TCP → socket.io handshake. */
async function diagnoseBackend(backendUrl) {
  const steps = [];
  const step = async (name, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      steps.push({ name, ok: true, ms: Date.now() - t0, detail: detail || '' });
      return true;
    } catch (err) {
      steps.push({ name, ok: false, ms: Date.now() - t0, detail: friendlyNetError(err) });
      return false;
    }
  };

  let url;
  try { url = new URL(backendUrl); } catch (_) {
    return [{ name: 'Backend URL', ok: false, detail: 'Invalid URL' }];
  }
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);

  const okDns = await step('Internet / DNS lookup', async () => {
    const { address } = await dns.lookup(url.hostname);
    return `${url.hostname} → ${address}`;
  });
  if (!okDns) return steps;

  const okTcp = await step(`Reach server (port ${port})`, () => new Promise((resolve, reject) => {
    const s = net.connect(port, url.hostname, () => { s.destroy(); resolve(''); });
    s.setTimeout(5000, () => { s.destroy(); reject(Object.assign(new Error('Timed out'), { code: 'ETIMEDOUT' })); });
    s.on('error', reject);
  }));
  if (!okTcp) return steps;

  await step('Backend handshake (socket.io)', async () => {
    const r = await testConnection(backendUrl);
    if (!r.ok) throw new Error(r.error);
    return '';
  });
  return steps;
}

/** One-off connection attempt used by the "Test connection" button. */
function testConnection(backendUrl, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const s = io(backendUrl, { ...SOCKET_OPTS, reconnection: false, timeout: timeoutMs });
    const done = (result) => { clearTimeout(timer); s.removeAllListeners(); s.disconnect(); resolve(result); };
    const timer = setTimeout(() => done({ ok: false, error: 'Timed out' }), timeoutMs + 500);
    s.on('connect', () => done({ ok: true }));
    s.on('connect_error', (err) => done({ ok: false, error: err.message }));
  });
}

/** Small ESC/POS test receipt. */
function testReceipt(storeId) {
  const ESC = '\x1b', GS = '\x1d';
  return (
    ESC + '@' +                    // init
    ESC + 'a' + '\x01' +           // center
    ESC + '!' + '\x30' + 'TEST PRINT\n' +
    ESC + '!' + '\x00' +
    'Commerce Sathi Print Agent\n' +
    '--------------------------------\n' +
    ESC + 'a' + '\x00' +
    `Store: ${storeId || '-'}\n` +
    `Time : ${new Date().toLocaleString()}\n` +
    '\nIf you can read this, the\nprinter is set up correctly.\n\n\n\n' +
    GS + 'V' + '\x41' + '\x03'     // partial cut
  );
}

module.exports = { Agent, testConnection, testReceipt, tcpPrint, probePrinter, diagnoseBackend };
