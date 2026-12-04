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

module.exports = {
  init,
  get file() { return logFile; },
  info: (m) => write('INFO', m),
  warn: (m) => write('WARN', m),
  error: (m) => write('ERROR', m),
};
