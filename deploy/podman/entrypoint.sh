#!/bin/sh
# Headless Chromium for WhatsApp Web, with a normal desktop user agent (WhatsApp refuses "HeadlessChrome").
set -e
CHROME=$(ls -d /ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell 2>/dev/null | head -1)
[ -x "$CHROME" ] || { echo "chromium not found" >&2; exit 1; }
VER=$("$CHROME" --version | grep -oE '[0-9]+' | head -1)
export HOME=/tmp XDG_CONFIG_HOME=/tmp/.config XDG_CACHE_HOME=/tmp/.cache
export WA_STUDIO_BROWSER="$CHROME"
export WA_STUDIO_BROWSER_ARGS="--no-sandbox --disable-dev-shm-usage --disable-gpu --disable-crash-reporter --disable-crashpad-for-testing --lang=id-ID"
export WA_STUDIO_USER_AGENT="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${VER}.0.0.0 Safari/537.36"
# a power cut / hard reboot leaves Chromium's profile lock behind, which blocks the next start
rm -f "${WA_STUDIO_HOME:-/data}"/browser-profile/Singleton* 2>/dev/null || true
exec node src/daemon.js
