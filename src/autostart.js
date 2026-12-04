'use strict';
/**
 * Start-at-login handling.
 *  - Windows / macOS: Electron's login item API.
 *  - Linux: an XDG autostart .desktop file (setLoginItemSettings is a no-op there).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const LINUX_FILE = path.join(os.homedir(), '.config', 'autostart', 'commerce-sathi-print-agent.desktop');

function linuxExec() {
  if (!app.isPackaged) return `"${process.execPath}" "${app.getAppPath()}" --hidden --no-sandbox`;
  // AppImage: execPath points into a temporary mount, so use the AppImage file itself.
  if (process.env.APPIMAGE) return `"${process.env.APPIMAGE}" --hidden`;
  // .deb: execPath is the real binary (<name>.bin); start through the launcher script next to it,
  // which adds --no-sandbox when needed (see scripts/afterPack.js).
  const launcher = process.execPath.replace(/\.bin$/, '');
  return `"${fs.existsSync(launcher) ? launcher : process.execPath}" --hidden`;
}

function isEnabled() {
  if (process.platform === 'linux') return fs.existsSync(LINUX_FILE);
  return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
}

function setEnabled(enabled) {
  if (process.platform === 'linux') {
    if (enabled) {
      fs.mkdirSync(path.dirname(LINUX_FILE), { recursive: true });
      fs.writeFileSync(LINUX_FILE, [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Commerce Sathi Print Agent',
        'Comment=Receives print jobs and sends them to store printers',
        `Exec=${linuxExec()}`,
        'Terminal=false',
        'X-GNOME-Autostart-enabled=true',
        'X-GNOME-Autostart-Delay=5',
        '',
      ].join('\n'));
    } else if (fs.existsSync(LINUX_FILE)) {
      fs.unlinkSync(LINUX_FILE);
    }
    return;
  }
  app.setLoginItemSettings({
    openAtLogin: enabled,
    openAsHidden: true, // macOS
    args: ['--hidden'], // Windows
  });
}

module.exports = { isEnabled, setEnabled };
