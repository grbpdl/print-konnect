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
  // When running from an AppImage, execPath points into a temporary mount; use the AppImage itself.
  const exe = process.env.APPIMAGE || process.execPath;
  // In dev (`electron .`) the app path must be passed as well.
  const extra = app.isPackaged ? '' : ` "${app.getAppPath()}"`;
  // AppImages can't use Chromium's SUID sandbox helper (it can't be root-owned inside the image),
  // and Ubuntu 24+ blocks the user-namespace fallback, so AppImages need --no-sandbox to start.
  const noSandbox = process.env.APPIMAGE ? ' --no-sandbox' : '';
  return `"${exe}"${extra} --hidden${noSandbox}`;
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
