#!/bin/bash
# Container entry point: data, site, then the tunnel connector; every night,
# new data. The connector is only up while the site answers: while the site
# reloads, Cloudflare sends every visitor to the droplet's connector.
set -u
DATA=${DATA:-/data}
APP=${APP:-/app}
cd "$DATA"
mkdir -p build-tiles
cp "$APP/refresh_ip2location.sh" "$DATA/"

app_pid=""; tunnel_pid=""

refresh() {
  echo "$(date '+%F %T') refreshing data"
  IP2LOCATION_TOKEN="$IP2LOCATION_TOKEN" ./refresh_ip2location.sh \
    || echo "WARNING: some data could not be refreshed, keeping the current data"
}

start_app() {
  node --max-old-space-size=1536 "$APP/app.js" &
  app_pid=$!
  for i in $(seq 1 300); do
    curl -fs -o /dev/null "http://127.0.0.1:${PORT}/" && { echo "site ready after ${i}s"; return 0; }
    kill -0 "$app_pid" 2>/dev/null || break
    sleep 1
  done
  echo "ERROR: the site did not start"; return 1
}

start_tunnel() {
  [ -n "${TUNNEL_TOKEN:-}" ] || { echo "no TUNNEL_TOKEN: site only, no connector"; return 0; }
  cloudflared tunnel --no-autoupdate run &
  tunnel_pid=$!
}

stop() {
  # connector first (it lets requests in progress finish), then the site
  [ -n "$tunnel_pid" ] && kill "$tunnel_pid" 2>/dev/null && wait "$tunnel_pid" 2>/dev/null
  [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null && wait "$app_pid" 2>/dev/null
  tunnel_pid=""; app_pid=""
}
trap 'stop; exit 0' TERM INT

refresh
start_app || exit 1
start_tunnel
while true; do
  # next refresh at 05:00 (the droplet refreshes at 04:00)
  now=$(date +%s); next=$(date -d "05:00" +%s)
  [ "$next" -le "$now" ] && next=$(date -d "tomorrow 05:00" +%s)
  sleep $((next - now)) & wait $!
  refresh
  stop
  start_app || exit 1
  start_tunnel
done
