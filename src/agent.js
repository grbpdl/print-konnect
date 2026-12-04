'use strict';
/**
 * Print agent core — ported from runner.js.
 * Connects to the backend over socket.io, joins the store room and forwards
 * `print:job` payloads to network printers over raw TCP (port 9100 by default).
 */
const EventEmitter = require('events');
const net = require('net');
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
    sock.on('timeout', () => { failed = new Error('TCP timeout'); sock.destroy(); });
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
      this.emit('job', { jobId, printer: printerIp || '?', ok: false, error: 'Missing printerIp or content', time: Date.now() });
      return;
    }
    const port = printerPort != null ? Number(printerPort) : 9100;
    await this.print({ jobId, host: printerIp, port, content });
  }

  /** Print and report the result as a `job` event. Returns { ok, error }. */
  async print({ jobId, host, port, content }) {
    const printer = `${host}:${port}`;
    log.info(`job ${jobId} → ${printer}`);
    try {
      await tcpPrint(host, port, content);
      log.info(`job ${jobId} → delivered to ${printer}`);
      this.emit('job', { jobId, printer, ok: true, time: Date.now() });
      return { ok: true };
    } catch (err) {
      log.error(`job ${jobId} → ${printer} failed: ${err.message}`);
      this.emit('job', { jobId, printer, ok: false, error: err.message, time: Date.now() });
      return { ok: false, error: err.message };
    }
  }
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

module.exports = { Agent, testConnection, testReceipt, tcpPrint };
