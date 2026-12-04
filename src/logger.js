'use strict';
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB, keeps one .1 backup

let logFile = null;

function init(dir) {
  fs.mkdirSync(dir, { recursive: true });
  logFile = path.join(dir, 'agent.log');
}

function rotate() {
  try {
    if (fs.statSync(logFile).size > MAX_BYTES) {
      fs.renameSync(logFile, logFile + '.1');
    }
  } catch (_) { /* file does not exist yet */ }
}

function write(level, msg) {
  const line = `${new Date().toISOString()} [${level}] ${msg}`;
  if (level === 'ERROR') console.error(line); else console.log(line);
  if (!logFile) return;
  try {
    rotate();
    fs.appendFileSync(logFile, line + '\n');
  } catch (_) { /* never crash because of logging */ }
}

/** Last `lines` lines of the log (reads at most the final 256 KB). */
function tail(lines = 300) {
  try {
    const size = fs.statSync(logFile).size;
    const len = Math.min(size, 256 * 1024);
    const fd = fs.openSync(logFile, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    return buf.toString('utf8').split('\n').filter(Boolean).slice(-lines).join('\n');
  } catch (_) { return ''; }
}

function clear() {
  try { fs.writeFileSync(logFile, ''); } catch (_) { /* ignore */ }
  try { fs.unlinkSync(logFile + '.1'); } catch (_) { /* ignore */ }
}

module.exports = {
  tail,
  clear,
  init,
  get file() { return logFile; },
  info: (m) => write('INFO', m),
  warn: (m) => write('WARN', m),
  error: (m) => write('ERROR', m),
};
