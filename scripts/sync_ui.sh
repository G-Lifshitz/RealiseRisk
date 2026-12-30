#!/bin/sh
# web/ui is the original of the shared interface. Chrome does not follow links out of the extension's folder and
# Metro does not bundle files outside mobile/, so both keep a copy. Run this after changing web/ui.
# With --check it changes nothing and fails if a copy is out of date.
set -e
cd "$(dirname "$0")/.."

copy() { # mode, from, to
  if [ "$1" = --check ]; then
    diff -r "$2" "$3" || { echo "$3 is out of date. Run scripts/sync_ui.sh"; exit 1; }
  else
    rm -rf "$3" && mkdir -p "$(dirname "$3")" && cp -R "$2" "$3"
  fi
}

copy "$1" web/ui extension/ui
for file in checks.js cost.js cuttings.js lines.js logo.js marks.js notice.js pen.js words.js; do
  copy "$1" "web/ui/$file" "mobile/lib/ui/$file"
done
copy "$1" web/samples.json mobile/lib/samples.json
