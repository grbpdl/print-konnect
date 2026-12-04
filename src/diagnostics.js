'use strict';
/**
 * "Export logs" — builds a single support .zip a store owner can send to support.
 */
const fs = require('fs');
const os = require('os');
const AdmZip = require('adm-zip');
const log = require('./logger');
const store = require('./store');

function networkInterfaces() {
  const out = {};
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    const v4 = (addrs || []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => `${a.address}/${a.netmask}`);
    if (v4.length) out[name] = v4;
  }
  return out;
}

/**
 * @param {string} outPath  where to write the zip
 * @param {object} info     extra runtime info (version, status, config, backendCheck, printerChecks, ...)
 */
function exportBundle(outPath, info) {
  const zip = new AdmZip();
  const summary = {
    generatedAt: new Date().toISOString(),
    ...info,
    system: {
      platform: process.platform,
      release: os.release(),
      arch: process.arch,
      hostname: os.hostname(),
      uptimeHours: Math.round(os.uptime() / 360) / 10,
      network: networkInterfaces(),
    },
    history: store.historyStats(),
    failedQueue: store.getQueue(),
    printers: store.getPrinters(),
  };
  zip.addFile('summary.json', Buffer.from(JSON.stringify(summary, null, 2)));

  const add = (p, name) => { try { if (fs.existsSync(p)) zip.addLocalFile(p, '', name); } catch (_) { /* skip */ } };
  add(log.file, 'agent.log');
  add(log.file + '.1', 'agent.log.1');
  add(store.files().history, 'print-history.jsonl');

  // Human-readable job history (CSV) for opening in Excel.
  const rows = store.getHistory('all', 5000).reverse();
  const csv = ['time,job_id,printer,result,error,source']
    .concat(rows.map((h) => [
      new Date(h.time).toISOString(), h.jobId || '', `${h.host}:${h.port}`, h.ok ? 'OK' : 'FAILED',
      (h.error || '').replace(/"/g, "'"), h.source || '',
    ].map((v) => `"${v}"`).join(',')))
    .join('\n');
  zip.addFile('print-history.csv', Buffer.from(csv));

  zip.writeZip(outPath);
  return outPath;
}

module.exports = { exportBundle };
