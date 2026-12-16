#!/bin/bash
# Container entry point: data, site, then the tunnel connector.
#
# The data is a copy of the droplet's (MIRROR_URL), not a download of its own:
# with the same data and the same code, both machines serve the same tile
# version, so the tiles the droplet warms in Cloudflare's cache serve the
# visitors of this machine too. Every few minutes, new data on the droplet is
# copied and the site restarts with it.
#
# The connector is only up while the site answers: while the site reloads,
# Cloudflare sends every visitor to the droplet's connector.
set -u
DATA=${DATA:-/data}
APP=${APP:-/app}
MIRROR_URL=${MIRROR_URL:-}
CHECK_EVERY=${CHECK_EVERY:-300}
cd "$DATA"
mkdir -p build-tiles .mirror
cp "$APP/refresh_ip2location.sh" "$DATA/"

# published name on the droplet -> file read by the app
FILES="IP2LOCATION-LITE-DB1.CSV:IP2LOCATION-LITE-DB1.CSV
IP2LOCATION-LITE-ASN.CSV:IP2LOCATION-LITE-ASN.CSV
nro-ipv4.txt:nro-ipv4.txt
ipv4-address-space.csv:build-tiles/ipv4-address-space.csv"

app_pid=""; tunnel_pid=""
mirror_key=""
if [ -n "$MIRROR_URL" ] && [ -n "${TUNNEL_TOKEN:-}" ]; then
  mirror_key="$(printf 'ipv4explorer-mirror:%s' "$TUNNEL_TOKEN" | sha256sum | cut -d' ' -f1)"
fi

# Download the files that changed on the droplet into .mirror/ (the request
# carries the date of our copy: unchanged files are not sent again).
# Sets $changed; fails if the droplet cannot be reached.
fetch() {
  changed=0
  local name file ref code since
  while IFS=: read -r name file; do
    ref=".mirror/$name"; [ -f "$ref" ] || ref="$file"
    # nginx answers 304 only when the date is exactly that of its file: any
    # other date, older or newer, downloads it (curl -z would skip older files)
    since=""
    [ -f "$ref" ] && since="If-Modified-Since: $(date -u -r "$ref" '+%a, %d %b %Y %H:%M:%S GMT')"
    code=$(curl -fsS -R --max-time 300 -H "X-Mirror-Key: $mirror_key" ${since:+-H "$since"} \
      -o ".mirror/$name.part" -w '%{http_code}' \
      "$MIRROR_URL/$name") || { rm -f ".mirror/$name.part"; return 1; }
    if [ "$code" = 200 ]; then
      mv ".mirror/$name.part" ".mirror/$name"; changed=1
    else
      rm -f ".mirror/$name.part"
    fi
  done <<< "$FILES"
}

# Copy the droplet's data. 0: new data installed, 1: nothing new, 2: error.
sync_data() {
  [ -n "$mirror_key" ] || return 2
  rm -f .mirror/*
  fetch || { echo "$(date '+%F %T') WARNING: cannot copy the droplet's data, keeping the current data"; return 2; }
  [ "$changed" = 1 ] || return 1
  # the droplet may still be writing its new files: wait until nothing moves
  while sleep 60; fetch || return 2; [ "$changed" = 1 ]; do :; done
  local name file
  while IFS=: read -r name file; do
    [ -f ".mirror/$name" ] && mv ".mirror/$name" "$file"
  done <<< "$FILES"
  echo "$(date '+%F %T') new data copied from the droplet"
  return 0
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
  if [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null; then
    # a stuck process may not stop: killed after 10 seconds
    for i in $(seq 1 10); do kill -0 "$app_pid" 2>/dev/null || break; sleep 1; done
    kill -9 "$app_pid" 2>/dev/null
    wait "$app_pid" 2>/dev/null
  fi
  tunnel_pid=""; app_pid=""
}
trap 'stop; exit 0' TERM INT

[ -n "$mirror_key" ] || echo "WARNING: no MIRROR_URL or TUNNEL_TOKEN: the data is not copied from the droplet"
sync_data
if [ ! -f IP2LOCATION-LITE-ASN.CSV ] && [ -n "${IP2LOCATION_TOKEN:-}" ]; then
  # first start without the droplet: our own download (different tile version)
  echo "no data from the droplet: downloading it"
  ./refresh_ip2location.sh || echo "WARNING: some data could not be downloaded"
fi
start_app || exit 1
start_tunnel
# Watchdog: the site is checked every WATCH_EVERY seconds; after WATCH_FAILS
# checks in a row without an answer (a request stuck in a loop blocks Node),
# it is restarted. New data is looked for every CHECK_EVERY seconds.
WATCH_EVERY=${WATCH_EVERY:-30}
WATCH_FAILS=${WATCH_FAILS:-3}
fails=0; waited=0
restart() { stop; start_app || exit 1; start_tunnel; fails=0; }
while true; do
  sleep "$WATCH_EVERY" & wait $!
  waited=$((waited + WATCH_EVERY))
  if curl -fs -o /dev/null --max-time 10 "http://127.0.0.1:${PORT}/"; then
    fails=0
  else
    fails=$((fails + 1))
    if [ "$fails" -ge "$WATCH_FAILS" ]; then
      echo "$(date '+%F %T') WARNING: the site has not answered for $fails checks, restarting it"
      restart
      continue
    fi
  fi
  if [ "$waited" -ge "$CHECK_EVERY" ]; then
    waited=0
    sync_data && restart
  fi
done
