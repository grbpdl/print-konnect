# Commerce Sathi Print Agent

A small desktop app installed on each store's computer. It receives print jobs from the Commerce Sathi backend and sends them to the store's network printers (receipt or kitchen printers on port 9100). It works on **Windows, macOS and Linux**.

Staff set it up once by entering the Backend URL and Store ID. After that it runs in the background in the system tray or menu bar, starts automatically when the computer starts, and reconnects on its own if the internet drops.

---

## How it works

```
Commerce Sathi backend ──(socket.io / websocket)──▶ Print Agent on store PC ──(raw TCP :9100)──▶ Printer
```

1. On start, the agent connects to `BACKEND_URL` over socket.io (websocket transport). It reconnects automatically, waiting 2 s at first and backing off up to 30 s.
2. Each time it connects, it sends `join:store` with `{ storeId }`, so the backend knows which store this device prints for.
3. The backend sends a `print:job` event: `{ jobId, printerIp, printerPort, content }`.
4. The agent opens a TCP connection to `printerIp:printerPort` (default port **9100**) and writes `content`, which is raw ESC/POS bytes sent as a binary string.
5. Every job is written to the log and shown in the app's "Recent jobs" list as ✓ or ✗.

## Project structure

```
printerapp/
├── package.json              App info, version, dependencies, build/installer settings
├── src/
│   ├── main.js               App startup, tray icon + menu, window, single-instance, IPC
│   ├── agent.js              Socket.io connection + print:job handling + TCP printing
│   ├── config.js             Saves/loads Backend URL + Store ID (config.json)
│   ├── autostart.js          "Start at login" for Windows / macOS / Linux
│   ├── logger.js             Writes agent.log (max 2 MB, keeps 1 backup)
│   ├── preload.js            Safe bridge between the window UI and the app
│   ├── ui/                   Setup + status window (index.html, ui.js, style.css)
│   └── assets/               App icon + tray icons (green/red/grey)
├── build/icon.png            Icon used for installers (512×512)
├── scripts/build-all.sh      Builds all installers in one go
├── .github/workflows/        Optional: build installers on GitHub Actions
├── runner.js                 Old single-store Node script (kept for reference)
└── dist/                     Build output (installers appear here)
```

**Tech:** Electron 33, socket.io-client 4, electron-builder 25. Store PCs **do not need Node.js**, because everything is bundled inside the installer.

### Where the app keeps its settings and logs (on the store PC)

| OS      | Folder |
|---------|--------|
| Windows | `%APPDATA%\Commerce Sathi Print Agent\` |
| macOS   | `~/Library/Application Support/Commerce Sathi Print Agent/` |
| Linux   | `~/.config/Commerce Sathi Print Agent/` |

The folder contains `config.json` (Backend URL + Store ID) and `agent.log`. To reset a device, delete `config.json` and restart the app. The setup screen will appear again.

### Changing the default Backend URL

The pre-filled URL is set by `DEFAULT_BACKEND_URL` in `src/config.js`. Change it, for example to the production URL, then rebuild.

---

## Building the installers

### One-time setup (on the build machine)

- Node.js 18+ and npm
- For the Windows `.exe` on Linux: **Docker** (or Wine)

```bash
cd printerapp
npm install
```

### Build everything

```bash
npm run build:all
```

This creates `dist/release-<version>/` containing:

| File | For |
|------|-----|
| `commerce-sathi-print-agent-<v>-windows-setup.exe` | Windows 10/11 (64-bit) |
| `commerce-sathi-print-agent-<v>-mac-arm64.zip` | Mac with Apple chip (M1/M2/M3/M4) |
| `commerce-sathi-print-agent-<v>-mac-x64.zip` | Mac with Intel chip |
| `commerce-sathi-print-agent-<v>-linux-amd64.deb` | Ubuntu / Debian / Linux Mint (recommended for Linux) |
| `commerce-sathi-print-agent-<v>-linux-x86_64.AppImage` | Any other Linux |

Upload these files to your server.

### Build one OS at a time

```bash
npm run dist:linux        # .deb + .AppImage
npm run dist:mac:zip      # Mac .zip (Intel + Apple chip) — works from Linux
npm run dist:mac          # Mac .dmg — only on a Mac
npm run dist:win:docker   # Windows .exe from Linux using Docker
npm run dist:win          # Windows .exe — on a Windows PC (or Linux with Wine)
```

These single-OS commands put the files straight into `dist/`.

---

## Releasing a new version after making changes

1. **Make your code changes** in `src/`.
2. **Test locally:**
   ```bash
   npm run start:linux     # on Linux
   npm start               # on Windows / macOS
   ```
3. **Increase the version number** in `package.json`, for example `"version": "1.0.0"` → `"1.0.1"`. You can also use:
   ```bash
   npm version patch --no-git-tag-version   # 1.0.0 → 1.0.1
   ```
4. **Build all installers:**
   ```bash
   npm run build:all
   ```
5. **Upload** the files from `dist/release-<new version>/` to your server, replacing the old download links.
6. **Update store PCs:** stores download the new installer and run it. It installs over the old version. Their Backend URL and Store ID are kept, because settings are stored outside the app folder.

---

## Installing on a store PC (instructions for staff)

**Windows:** Run the `-windows-setup.exe` → Next → Install. The app opens automatically.
If you see *"Windows protected your PC"*, click **More info → Run anyway**. This appears because the app isn't code-signed yet.

**Mac:**
1. Unzip the file, then drag **Commerce Sathi Print Agent** into **Applications**.
2. Open **Terminal** once and run:
   ```bash
   xattr -cr "/Applications/Commerce Sathi Print Agent.app"
   ```
   This step is needed because the app isn't signed with an Apple certificate. Without it, macOS says the app "is damaged".
3. Open the app from Applications. It appears in the top menu bar, not in the Dock.

**Linux (Ubuntu/Debian):**
```bash
sudo apt install ./commerce-sathi-print-agent-<v>-linux-amd64.deb
```
Then open "Commerce Sathi Print Agent" from the app menu.
On Ubuntu, the tray icon only shows if the "AppIndicator" GNOME extension is enabled. The agent works either way.

**AppImage (other Linux):** `chmod +x` the file, then run it with `--no-sandbox`.

### First-time setup (all OS)
1. **Backend URL** is pre-filled; leave it unless told otherwise.
2. Enter the **Store ID**.
3. Click **Test connection** (optional), then **Save & Start**.
4. Optionally, use **Test print** with the printer's IP to confirm it prints.
5. Close the window. The agent keeps running in the tray or menu bar and starts automatically with the computer.

To stop it completely: tray icon → **Quit**. Printing stops until the app is opened again.

---

## Known limitations / future improvements

- **Code signing:** the installers are unsigned, so Windows shows a SmartScreen warning and Mac needs the `xattr` step. Buying a Windows code-signing certificate and an Apple Developer account ($99/yr) removes both. Provide them via `CSC_LINK` / `CSC_KEY_PASSWORD` when building.
- **Mac `.dmg`:** a `.dmg` with drag-to-Applications can only be built on a Mac (`npm run dist:mac`). From Linux we produce `.zip` files instead.
- **Auto-update:** not included yet. Stores reinstall to update. electron-updater could be added later.
