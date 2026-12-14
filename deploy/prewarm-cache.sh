#!/bin/bash
# Ask the site, through Cloudflare, for every tile of the lowest zoom levels,
# so that visitors get them from Cloudflare's cache instead of waiting for the
# server to draw them. The tile version changes with the data and the code,
# so this is worth running after each deploy and each daily data refresh.
#
# Usage: prewarm-cache.sh [max zoom, default 6] [site, default https://ipv4.dev.sarl]
# Cloudflare caches per data center: enable Tiered Cache (Caching > Tiered
# Cache) so that the warmed tiles serve every data center.
set -euo pipefail

MAX=${1:-6}
SITE=${2:-https://ipv4.dev.sarl}
PARALLEL=1   # the server has one CPU: one tile at a time leaves room for visitors

version=$(curl -fsS "$SITE/" | grep -o 'id="tileversion">[^<]*' | cut -d'>' -f2)
if [ -z "$version" ]; then
  echo "No tile version found on $SITE/"; exit 1
fi

urls() {
  for layout in "" "/hilbert"; do
    for z in $(seq 0 "$MAX"); do
      n=$((1 << z))
      for ((x = 0; x < n; x++)); do
        for ((y = 0; y < n; y++)); do
          echo "$SITE/tiles$layout/$z/$x/$y.svg?v=$version"
        done
      done
    done
  done
}

start=$(date +%s)
# cf-cache-status: HIT (already cached) or MISS/EXPIRED (drawn now, cached from now on)
urls | xargs -P "$PARALLEL" -n 1 curl -s -o /dev/null -D - --max-time 60 \
  | grep -i '^cf-cache-status' | awk '{print toupper($2)}' | tr -d '\r' | sort | uniq -c \
  | awk -v v="$version" -v t="$(( $(date +%s) - start ))" '{printf "%s %s  ", $2, $1} END {printf "(tile version %s, zooms 0-%s, both layouts)\n", v, "'"$MAX"'"}'
echo "Done in $(( $(date +%s) - start ))s"
