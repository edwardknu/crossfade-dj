#!/bin/bash
# Starts Crossfade on a Mac. The first time, run it from Terminal:  bash "Start Crossfade.command"
# That also makes it double-clickable and adds the "crossfade" command.
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$SELF")" || exit 1
URL=http://localhost:4747/

if ! command -v npm >/dev/null 2>&1; then
  echo "Crossfade needs Node.js. Install it from https://nodejs.org, open a new Terminal window, and try again."
  exit 1
fi

chmod +x "$SELF" 2>/dev/null
RC="$HOME/.zshrc"
if ! grep -q '^# Crossfade DJ$' "$RC" 2>/dev/null; then
  printf '\n# Crossfade DJ\ncrossfade() { bash %q; }\n' "$SELF" >> "$RC"
  echo 'Added the "crossfade" command. It works in every new Terminal window.'
fi

if curl -s "$URL" 2>/dev/null | grep -q "Crossfade DJ"; then
  open "$URL"
  echo "Crossfade is already running. Opened it in your browser."
  exit 0
fi

# Packages differ between Windows and Mac, so ones copied from another computer are replaced.
MARK="node_modules/.installed-on-$(uname -s)-$(uname -m)"
if [ ! -f "$MARK" ] || [ ! -d node_modules/ws ]; then
  echo "Installing what Crossfade needs. This takes about a minute."
  if ! npm ci --no-fund --no-audit; then
    echo "The install failed. Check your internet connection and try again."
    exit 1
  fi
  touch "$MARK"
fi

echo "Opening Crossfade in your browser. Keep this window open while you play; close it to stop."
npm start
