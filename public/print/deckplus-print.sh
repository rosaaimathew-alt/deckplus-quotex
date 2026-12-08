#!/bin/bash
# Deck Plus print helper (Mac). Runs in the background on the office computer
# (installed by install.sh, started by macOS at login). Every few seconds it asks
# deckplus.app for packets sent to print, and prints each part on its own paper
# (letter, 11×17) at actual size, with no print window. Nothing else is touched.
DIR="$HOME/.deckplus-print"
KEY="$(cat "$DIR/key" 2>/dev/null)"
API="${DECKPLUS_API:-https://www.deckplus.app/api/booking}"
LOG="$DIR/print.log"
[ -z "$KEY" ] && { echo "no key in $DIR/key" >> "$LOG"; exit 1; }

printer() {   # the printer named in ~/.deckplus-print/printer, else the Mac's default printer
  local p; p="$(cat "$DIR/printer" 2>/dev/null)"
  [ -z "$p" ] && p="$(lpstat -d 2>/dev/null | sed 's/^.*: *//')"
  echo "$p"
}
# The paper as this printer names it (its own list), e.g. Tabloid or 11x17
paper() {
  local want="$1" sizes n
  sizes="$(lpoptions -p "$(printer)" -l 2>/dev/null | grep -iE '^(PageSize|media)' | sed 's/^[^:]*: *//' | tr ' ' '\n' | tr -d '*')"
  case "$want" in
    tabloid) n="$(echo "$sizes" | grep -iE '^(tabloid|11x17|ledger)$' | head -1)"; [ -z "$n" ] && n="$(echo "$sizes" | grep -iE 'tabloid|11x17' | head -1)"; echo "${n:-Tabloid}" ;;
    legal) n="$(echo "$sizes" | grep -iE '^legal$' | head -1)"; echo "${n:-Legal}" ;;
    letter) n="$(echo "$sizes" | grep -iE '^letter$' | head -1)"; echo "${n:-Letter}" ;;
    *) echo "Custom.$want" ;;
  esac
}

# Black and white, by every name printers use for it (a printer ignores the ones it doesn't know)
BW="-o print-color-mode=monochrome -o ColorModel=Gray -o XROutputColor=PrintAsGrayscale -o XRXColor=Black -o BRMonoColor=Mono -o SelectColor=Grayscale"
# Keep this helper up to date: a newer copy on deckplus.app replaces this one (macOS restarts it).
update() {
  local t="$DIR/new.sh"
  if curl -fsS --max-time 30 -o "$t" "${DECKPLUS_SCRIPT:-https://www.deckplus.app/print/deckplus-print.sh}" 2>/dev/null && head -1 "$t" | grep -q '^#!/bin/bash' && ! cmp -s "$t" "$DIR/deckplus-print.sh"; then
    mv "$t" "$DIR/deckplus-print.sh"; chmod +x "$DIR/deckplus-print.sh"; echo "$(date '+%F %T') updated" >> "$LOG"; exit 0
  fi
  rm -f "$t"
}
n=0
while true; do
  [ $((n % 450)) -eq 0 ] && [ -z "$DECKPLUS_API" ] && update   # about every half hour
  n=$((n + 1))
  jobs="$(curl -fsS --max-time 25 -H "X-Print-Key: $KEY" "$API?print=next" 2>>"$LOG")"
  if [ -n "$jobs" ]; then
    while IFS=$'\t' read -r id media url; do
      [ -z "$url" ] && continue
      f="${TMPDIR:-/tmp}/deckplus-$$-$RANDOM.pdf"
      ok=0
      if curl -fsS --max-time 120 -o "$f" "$url" 2>>"$LOG"; then
        if lp -d "$(printer)" -o media="$(paper "$media")" -o print-scaling=none -o fit-to-page=false -o sides=one-sided $BW "$f" >>"$LOG" 2>&1; then ok=1; fi
      fi
      echo "$(date '+%F %T') job $id $media ok=$ok" >> "$LOG"
      rm -f "$f"
      curl -fsS --max-time 25 -X POST -H "X-Print-Key: $KEY" "$API?print=done&id=$id&ok=$ok" >/dev/null 2>>"$LOG"
    done <<< "$jobs"
  fi
  sleep 4
done
