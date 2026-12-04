#!/usr/bin/env node
/**
 * Commerce Sathi Print Agent — auto-generated
 * Store : 01a11097-8f14-725c-936a-b6e36f01fd1c
 * Backend   : https://staging.commercesathi.backend.cliffbyte.com
 *
 * Requirements: Node.js 16+ (https://nodejs.org)
 * Usage: node cliffbyte-agent.js
 *
 * On first run, dependencies are installed automatically (~30 s).
 * Keep this window open — the agent must stay running for printing to work.
 */
'use strict';
const path = require('path');
const fs   = require('fs');
const os   = require('os');
const { execSync } = require('child_process');
const net  = require('net');

const BACKEND_URL  = 'https://staging.commercesathi.backend.cliffbyte.com';
const STORE_ID = '01a11097-8f14-725c-936a-b6e36f01fd1c';

// ── Auto-install socket.io-client on first run ────────────────────────────────
const dir = path.join(os.homedir(), '.cliffbyte-agent');
fs.mkdirSync(dir, { recursive: true });
const pkgJson = path.join(dir, 'package.json');
if (!fs.existsSync(pkgJson))
  fs.writeFileSync(pkgJson, '{"dependencies":{"socket.io-client":"^4.8.1"}}');
if (!fs.existsSync(path.join(dir, 'node_modules', 'socket.io-client'))) {
  console.log('[agent] First run — installing dependencies (may take ~30 s)...');
  execSync('npm install --prefer-offline', { cwd: dir, stdio: 'inherit' });
  console.log('[agent] Install complete.\n');
}
const { io } = require(path.join(dir, 'node_modules', 'socket.io-client'));
// ─────────────────────────────────────────────────────────────────────────────

console.log('[agent] Connecting to ' + BACKEND_URL);

const socket = io(BACKEND_URL, {
  reconnection: true,
  reconnectionDelay: 2000,
  reconnectionDelayMax: 30000,
  transports: ['websocket'],
});

socket.on('connect', () => {
  console.log('[agent] Connected (' + socket.id + ')');
  socket.emit('join:store', { storeId: STORE_ID });
  console.log('[agent] Ready — listening for print jobs. Keep this window open.');
});
socket.on('disconnect', reason => console.warn('[agent] Disconnected: ' + reason + ' — reconnecting...'));
socket.on('connect_error', err => console.error('[agent] Connection error: ' + err.message));

socket.on('print:job', job => {
  const { jobId, printerIp, printerPort, content } = job;
  if (!printerIp || !content) { console.error('[agent] job ' + jobId + ' — missing fields, skipping'); return; }
  const port = printerPort != null ? printerPort : 9100;
  console.log('[agent] job ' + jobId + ' → ' + printerIp + ':' + port);
  tcpPrint(printerIp, port, content, jobId);
});

function tcpPrint(host, port, content, jobId) {
  const sock = new net.Socket();
  sock.setTimeout(5000);
  sock.connect(port, host, () => {
    sock.setTimeout(0);
    sock.write(Buffer.from(content, 'binary'), () => {
      sock.end();
    });
  });
  sock.on('close', () => { console.log('[agent] job ' + jobId + ' → delivered to ' + host + ':' + port); });
  sock.on('error',   err => { console.error('[agent] job ' + jobId + ' → TCP error: ' + err.message); sock.destroy(); });
  sock.on('timeout', ()  => { console.error('[agent] job ' + jobId + ' → TCP timeout');               sock.destroy(); });
}
