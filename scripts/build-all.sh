#!/usr/bin/env bash
# Builds every installer we can from this machine into ./dist
#   Linux : .deb + .AppImage            (native)
#   macOS : .zip for Intel + Apple Silicon (from Linux; on a Mac you also get a .dmg)
#   Windows: setup .exe                 (needs Wine, or Docker → electronuserland/builder:wine)
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
echo "==> Building Commerce Sathi Print Agent v$VERSION"

[ -d node_modules ] || npm install
rm -rf dist

echo "==> Linux"
npx electron-builder --linux --publish never

echo "==> macOS"
if [ "$(uname)" = "Darwin" ]; then
  npx electron-builder --mac --publish never
else
  npx electron-builder --mac zip --x64 --arm64 --publish never
fi

echo "==> Windows"
if [ "$(uname)" = "Darwin" ] || command -v wine >/dev/null 2>&1; then
  npx electron-builder --win --publish never
elif command -v docker >/dev/null 2>&1; then
  docker run --rm -v "$PWD":/project -w /project electronuserland/builder:wine \
    bash -c "npx electron-builder --win --publish never && chown -R $(id -u):$(id -g) dist"
else
  echo "!! Skipping Windows: install Wine or Docker (or run 'npm run dist:win' on a Windows PC)"
fi

# Keep only the files users download
mkdir -p "dist/release-$VERSION"
find dist -maxdepth 1 -type f \( -name '*.exe' -o -name '*.dmg' -o -name '*.zip' -o -name '*.deb' -o -name '*.AppImage' \) \
  -exec mv {} "dist/release-$VERSION/" \;

echo
echo "==> Done. Upload these files to your server:"
ls -lh "dist/release-$VERSION"
