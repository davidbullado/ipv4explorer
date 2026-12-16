#!/bin/bash
# Run every minute by ipv4explorer-watchdog.timer, as root. When the instance
# nginx sends visitors to has not answered for WATCH_FAILS checks in a row (a
# request stuck in a loop blocks Node), switch to a fresh instance with
# switch-app.sh: it starts the other port, then stops the stuck one.
set -uo pipefail

UPSTREAM=/etc/nginx/ipv4explorer-upstream.conf
STATE=/run/ipv4explorer-watchdog.fails
LOCK=/run/ipv4explorer-switch.lock
WATCH_FAILS=${WATCH_FAILS:-3}
DIR="$(cd "$(dirname "$0")" && pwd)"

# a deployment or a data refresh is switching instances: not our business
exec 9>"$LOCK"
flock -n 9 || exit 0
flock -u 9

active=$(grep -o '127.0.0.1:[0-9]*' "$UPSTREAM" 2>/dev/null | cut -d: -f2)
active=${active:-3000}
if curl -fs -o /dev/null --max-time 10 "http://127.0.0.1:$active/"; then
  rm -f "$STATE"
  exit 0
fi
fails=$(( $(cat "$STATE" 2>/dev/null || echo 0) + 1 ))
echo "$fails" > "$STATE"
echo "port $active did not answer ($fails/$WATCH_FAILS)"
[ "$fails" -ge "$WATCH_FAILS" ] || exit 0
rm -f "$STATE"
echo "WARNING: port $active has not answered for $fails minutes, switching to a fresh instance"
exec "$DIR/switch-app.sh"
