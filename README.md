# Commerce Sathi Print Agent

Desktop tray app (Windows / macOS / Linux). It receives `print:job` events from the Commerce Sathi backend over socket.io and sends them to network printers over raw TCP (port 9100).

## For store staff
1. Install: `.exe` (Windows), `.dmg` (Mac), `.deb` (Ubuntu/Debian) or `.AppImage` (other Linux).
2. Open the app. Enter the **Backend URL** (pre-filled) and the **Store ID**, then click **Save & Start**.
3. That's all. The agent runs in the system tray or menu bar and starts automatically at login. Closing the window doesn't stop it. To stop it, use **Quit** in the tray menu.

Use **Test print** in the app window to check a printer by IP.

## Developers
```
npm install
npm start            # Windows / macOS
npm run start:linux  # Linux dev (adds --no-sandbox)
npm run dist:linux   # → dist/*.AppImage, dist/*.deb
npm run dist:win     # build on Windows → dist/*.exe
npm run dist:mac     # build on macOS  → dist/*.dmg
```
All three installers can also be built by GitHub Actions (`.github/workflows/build.yml`). Run it manually or push a `v*` tag.

Config and logs live in the OS app-data folder:
- Linux: `~/.config/Commerce Sathi Print Agent/`
- Windows: `%APPDATA%\Commerce Sathi Print Agent\`
- macOS: `~/Library/Application Support/Commerce Sathi Print Agent/`

Each folder holds `config.json` and `agent.log`.

Builds are unsigned, so Windows SmartScreen shows "More info → Run anyway" and macOS needs right-click → Open the first time. Add signing certificates through the electron-builder `CSC_LINK` / `CSC_KEY_PASSWORD` env vars to remove these warnings.
# print-konnect
# print-konnect
