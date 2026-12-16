#!/bin/bash
# Start the new version of the app next to the running one, then switch nginx
# to it: no request is lost (blue/green deployment). Run as root.
#
# Two instances, ipv4explorer@3000 and ipv4explorer@3001 (systemd template);
# /etc/nginx/ipv4explorer-upstream.conf says which one nginx sends visitors to.
# If the new instance does not answer, it is stopped and the running one stays.
set -euo pipefail

# one switch at a time (deployment, data refresh, watchdog)
exec 9>/run/ipv4explorer-switch.lock
flock -w 900 9

UPSTREAM=/etc/nginx/ipv4explorer-upstream.conf
active=$(grep -o '127.0.0.1:[0-9]*' "$UPSTREAM" 2>/dev/null | cut -d: -f2 || true)
active=${active:-3000}
if [ "$active" = "3000" ]; then next=3001; else next=3000; fi

echo "Starting the new version on port $next (port $active keeps serving)"
systemctl restart "ipv4explorer@$next"
# loading the data takes ~20 s, longer while both instances share the memory
for i in $(seq 1 180); do
  code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$next/" || true)
  [ "$code" = "200" ] && break
  if ! systemctl is-active --quiet "ipv4explorer@$next"; then
    break
  fi
  sleep 1
done
if [ "$code" != "200" ]; then
  echo "ERROR: the new version did not start (HTTP $code), port $active keeps serving"
  journalctl -u "ipv4explorer@$next" -n 20 --no-pager || true
  systemctl stop "ipv4explorer@$next" || true
  exit 1
fi
echo "Port $next answers after ${i}s: switching nginx"

echo "server 127.0.0.1:$next;" > "$UPSTREAM"
nginx -t -q
systemctl reload nginx   # graceful: requests in progress finish on the old instance

# boot with the new one, then let the old one finish its requests
systemctl enable --quiet "ipv4explorer@$next"
systemctl disable --quiet "ipv4explorer@$active" 2>/dev/null || true
sleep 5
systemctl stop "ipv4explorer@$active" 2>/dev/null || true
# single instance of the first setups
if systemctl list-unit-files ipv4explorer.service >/dev/null 2>&1; then
  systemctl disable --now --quiet ipv4explorer.service 2>/dev/null || true
fi
echo "Switched to port $next"

# the tile version changed (new data or code): fill Cloudflare's cache with the
# low zoom tiles again, in the background (about 20 minutes)
APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
systemd-run --quiet --unit=ipv4explorer-prewarm --collect \
  "$APP_DIR/deploy/prewarm-cache.sh" 6 >/dev/null 2>&1 \
  && echo "Warming Cloudflare's cache in the background (journalctl -u ipv4explorer-prewarm)" \
  || echo "Cache warming already running"
