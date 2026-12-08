#!/bin/bash
# Deck Plus print helper: one-time setup on the office Mac.
#   curl -fsSL https://www.deckplus.app/print/install.sh | bash -s <key>
# Saves the key, puts the helper in ~/.deckplus-print and has macOS start it at
# login (and now). Run it again to update; remove with:
#   launchctl unload ~/Library/LaunchAgents/app.deckplus.print.plist; rm -rf ~/.deckplus-print ~/Library/LaunchAgents/app.deckplus.print.plist
set -e
KEY="$1"
[ -z "$KEY" ] && { echo "Usage: bash install.sh <key>"; exit 1; }
DIR="$HOME/.deckplus-print"
mkdir -p "$DIR" "$HOME/Library/LaunchAgents"
printf '%s' "$KEY" > "$DIR/key"; chmod 600 "$DIR/key"
curl -fsSL https://www.deckplus.app/print/deckplus-print.sh -o "$DIR/deckplus-print.sh"
chmod +x "$DIR/deckplus-print.sh"
PL="$HOME/Library/LaunchAgents/app.deckplus.print.plist"
cat > "$PL" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>app.deckplus.print</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$DIR/deckplus-print.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
EOF
launchctl unload "$PL" 2>/dev/null || true
launchctl load "$PL"
echo "Deck Plus printing is on. Packets print on: $(lpstat -d 2>/dev/null | sed 's/^.*: *//')"
