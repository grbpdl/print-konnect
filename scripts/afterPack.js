'use strict';
/**
 * electron-builder afterPack hook (Linux only).
 *
 * Ubuntu 24.04+ blocks Chromium's user-namespace sandbox for apps without an AppArmor profile,
 * and AppImages can never ship a root-owned SUID chrome-sandbox. Either way Electron aborts with
 * "The SUID sandbox helper binary was found, but is not configured correctly".
 *
 * Fix: rename the real binary to <name>.bin and put a tiny launcher script in its place. The
 * launcher starts the app normally when the SUID sandbox is correctly installed, and with
 * --no-sandbox otherwise. The app only loads its own bundled UI (no remote web content), so
 * running without Chromium's sandbox is acceptable here.
 */
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'linux') return;
  const name = context.packager.executableName;
  const exe = path.join(context.appOutDir, name);
  const bin = exe + '.bin';
  if (fs.existsSync(bin)) return; // already wrapped

  fs.renameSync(exe, bin);
  fs.writeFileSync(exe, `#!/bin/bash
# Launcher for Commerce Sathi Print Agent — see scripts/afterPack.js
HERE="$(dirname "$(readlink -f "$0")")"
if [ "$(stat -c '%u %a' "$HERE/chrome-sandbox" 2>/dev/null)" = "0 4755" ]; then
  exec "$HERE/${name}.bin" "$@"
fi
exec "$HERE/${name}.bin" --no-sandbox "$@"
`);
  fs.chmodSync(exe, 0o755);
  console.log(`  • linux launcher  wrapped ${name} → ${name}.bin (adds --no-sandbox when SUID sandbox is unavailable)`);
};
