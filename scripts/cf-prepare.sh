#!/usr/bin/env bash
# Copies the built site into a folder ready for Cloudflare Pages.
# Cloudflare serves app.html at /app (and redirects /app.html there), so links point to "app"
# to stop the iPhone offline cache from storing a redirect.
set -euo pipefail
SRC="${1:-public}"; OUT="${2:-cfdist}"
rm -rf "$OUT"; cp -r "$SRC" "$OUT"
cp hosting/_headers "$OUT/_headers"
find "$OUT" -name '*.html' -print0 | xargs -0 sed -i -E 's#href="((\.\./)*)app\.html#href="\1app#g'
sed -i 's#"start_url": "app.html"#"start_url": "app"#' "$OUT/manifest.webmanifest"
sed -i 's#const SHELL = \["app.html",#const SHELL = ["app",#; s#p.endsWith("app.html")#(p.endsWith("/app") || p.endsWith("app.html"))#' "$OUT/sw.js"
echo "Cloudflare folder ready: $OUT"
