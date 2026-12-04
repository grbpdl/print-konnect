'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_BACKEND_URL = 'https://staging.commercesathi.backend.cliffbyte.com';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let configFile = null;

function init(dir) {
  fs.mkdirSync(dir, { recursive: true });
  configFile = path.join(dir, 'config.json');
}

/** Returns the saved config, or null if the app has never been set up. */
function load() {
  try {
    const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    if (cfg && cfg.backendUrl && cfg.storeId) return cfg;
  } catch (_) { /* missing or corrupt */ }
  return null;
}

function save(cfg) {
  const clean = {
    backendUrl: String(cfg.backendUrl || '').trim().replace(/\/+$/, ''),
    storeId: String(cfg.storeId || '').trim(),
  };
  const tmp = configFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2));
  fs.renameSync(tmp, configFile);
  return clean;
}

/** Returns { ok, errors[], warnings[] } */
function validate(cfg) {
  const errors = [];
  const warnings = [];
  const url = String(cfg.backendUrl || '').trim();
  const storeId = String(cfg.storeId || '').trim();
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') errors.push('Backend URL must start with http:// or https://');
  } catch (_) {
    errors.push('Backend URL is not a valid URL');
  }
  if (!storeId) errors.push('Store ID is required');
  else if (!UUID_RE.test(storeId)) warnings.push('Store ID does not look like a UUID — please double-check it');
  return { ok: errors.length === 0, errors, warnings };
}

module.exports = { init, load, save, validate, DEFAULT_BACKEND_URL };
