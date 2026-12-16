#!/bin/bash
# Install / update IPv4 Explorer on a fresh Ubuntu 24.04 droplet.
# Run as root:  bash setup-droplet.sh [branch]
# Re-running it updates the code to the latest commit of the branch.
#
# Settings live in /etc/ipv4explorer.env (root only), one VAR=value per line:
#   IP2LOCATION_TOKEN=...      required, asked on the first run
#   V4_HOST=v4.example.org     optional: IPv4-only hostname (DNS A record only,
#                              not proxied) answering /ip, so the page can place
#                              visitors who browse over IPv6
#   LE_EMAIL=you@example.org   with V4_HOST: Let's Encrypt account email; setting
#                              it accepts the Let's Encrypt Subscriber Agreement
#   TUNNEL_TOKEN=...           optional: token of a Cloudflare tunnel; the droplet
#                              runs one of its connectors (route: http://localhost:8080)
#                              and, with V4_HOST, lets the other connectors copy its
#                              data (deploy/pc), so that every machine serves the
#                              same site
set -euo pipefail

BRANCH="${1:-production}"
REPO="${REPO:-https://github.com/davidbullado/ipv4explorer.git}"
APP_USER="ipv4"
APP_HOME="/opt/ipv4explorer"
APP_DIR="$APP_HOME/app"
ENV_FILE="/etc/ipv4explorer.env"

[ "$(id -u)" -eq 0 ] || { echo "Run as root"; exit 1; }

echo "==> System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
apt-get install -yq git curl ca-certificates unzip wget whois nginx ufw unattended-upgrades

echo "==> Node.js 22"
if ! node -v 2>/dev/null | grep -q '^v22\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -yq nodejs
fi
node -v

echo "==> Application user"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$APP_HOME" --shell /usr/sbin/nologin "$APP_USER"

echo "==> IP2Location token"
if [ ! -s "$ENV_FILE" ]; then
  read -rsp "IP2Location token (input hidden): " TOKEN; echo
  [ -n "$TOKEN" ] || { echo "Token required"; exit 1; }
  install -m 600 -o root -g root /dev/null "$ENV_FILE"
  echo "IP2LOCATION_TOKEN=$TOKEN" > "$ENV_FILE"
  unset TOKEN
fi

# value of a setting from $ENV_FILE ("" when absent)
conf() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
V4_HOST="$(conf V4_HOST)"
LE_EMAIL="$(conf LE_EMAIL)"
if [ -n "$V4_HOST" ] && ! [[ "$V4_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]; then
  echo "Invalid V4_HOST in $ENV_FILE: $V4_HOST"; exit 1
fi
if [ -n "$V4_HOST" ]; then
  apt-get install -yq certbot
fi

echo "==> Code ($BRANCH)"
if [ -d "$APP_DIR/.git" ]; then
  sudo -u "$APP_USER" git -C "$APP_DIR" fetch --quiet origin "$BRANCH"
  sudo -u "$APP_USER" git -C "$APP_DIR" checkout --quiet -B "$BRANCH" "origin/$BRANCH"
else
  sudo -u "$APP_USER" git clone --quiet --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
sudo -u "$APP_USER" git -C "$APP_DIR" log --oneline -1

echo "==> Build"
cd "$APP_DIR"
sudo -u "$APP_USER" -H npm ci --no-audit --no-fund
sudo -u "$APP_USER" -H npm run build

echo "==> Swap"
# safety margin for memory peaks (loading the data, building the app)
if ! swapon --show | grep -q .; then
  if [ ! -f /swapfile ]; then
    fallocate -l 1G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Data"
# The token is only readable by root: pass it to the refresh script as the app user.
sudo -u "$APP_USER" env IP2LOCATION_TOKEN="$(conf IP2LOCATION_TOKEN)" ./refresh_ip2location.sh \
  || echo "WARNING: some data could not be refreshed (see above), the site keeps its current data"

echo "==> systemd units"
# two instances (ports 3000 and 3001): a new version starts next to the running
# one, and nginx switches to it once it answers (deploy/switch-app.sh)
cat > /etc/systemd/system/ipv4explorer@.service <<EOF
[Unit]
Description=IPv4 Explorer (port %i)
After=network-online.target
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production PORT=%i HOST=127.0.0.1${V4_HOST:+ IPV4_LOOKUP_URL=https://$V4_HOST/ip}
# the data takes about 1 GB in memory: above Node's default heap limit on a 2 GB droplet
ExecStart=/usr/bin/node --max-old-space-size=1536 app.js
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$APP_DIR

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/ipv4explorer-refresh.service <<EOF
[Unit]
Description=Refresh IPv4 Explorer data

[Service]
Type=oneshot
User=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$APP_DIR/refresh_ip2location.sh
# load the new data, even when a source failed (the other ones were refreshed),
# without interrupting the site
ExecStopPost=+$APP_DIR/deploy/switch-app.sh
EOF

cat > /etc/systemd/system/ipv4explorer-refresh.timer <<EOF
[Unit]
Description=Refresh IPv4 Explorer data daily

[Timer]
OnCalendar=*-*-* 04:00:00
RandomizedDelaySec=30m
Persistent=true

[Install]
WantedBy=timers.target
EOF

# restarts the site when it stops answering (deploy/watchdog.sh)
cat > /etc/systemd/system/ipv4explorer-watchdog.service <<EOF
[Unit]
Description=Restart IPv4 Explorer when it stops answering

[Service]
Type=oneshot
ExecStart=$APP_DIR/deploy/watchdog.sh
EOF

cat > /etc/systemd/system/ipv4explorer-watchdog.timer <<EOF
[Unit]
Description=Check every minute that IPv4 Explorer answers

[Timer]
OnActiveSec=2min
OnBootSec=5min
OnUnitActiveSec=1min
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now ipv4explorer-refresh.timer
systemctl enable --now ipv4explorer-watchdog.timer
# the instance nginx sends visitors to (the first setups ran a single
# instance on port 3000)
[ -s /etc/nginx/ipv4explorer-upstream.conf ] || echo "server 127.0.0.1:3000;" > /etc/nginx/ipv4explorer-upstream.conf

echo "==> nginx"
# HTTPS for Cloudflare "Full (strict)": put a Cloudflare Origin Certificate in
# /etc/ssl/cloudflare/origin.pem and its key in /etc/ssl/cloudflare/origin.key
CERT=/etc/ssl/cloudflare/origin.pem
KEY=/etc/ssl/cloudflare/origin.key
LE_WEBROOT=/var/www/letsencrypt
LE_LIVE="/etc/letsencrypt/live/$V4_HOST"

# The main site only answers through Cloudflare: its address is public (the
# IPv4-only host is not proxied), and direct visits would skip Cloudflare's
# cache and protections, and could fake the visitor address header.
# Cloudflare's address ranges, refreshed at each setup (kept if unreachable).
CF_RANGES=/etc/nginx/cloudflare-ranges.conf
CF_REALIP=/etc/nginx/cloudflare-realip.conf
# (fetched one at a time: the lists do not end with a newline)
if cf4=$(curl -fsS --max-time 20 https://www.cloudflare.com/ips-v4) \
    && cf6=$(curl -fsS --max-time 20 https://www.cloudflare.com/ips-v6) \
    && cf=$(printf '%s\n%s\n' "$cf4" "$cf6") \
    && [ "$(echo "$cf4" | grep -cE '^[0-9.]+/[0-9]+$')" -ge 10 ]; then
  echo "$cf" | grep -E '^[0-9a-f.:]+/[0-9]+$' | sed 's/$/ 1;/' > "$CF_RANGES"
  { echo "$cf" | grep -E '^[0-9a-f.:]+/[0-9]+$' | sed 's/^/set_real_ip_from /; s/$/;/'
    # the tunnel connector, on this server
    echo "set_real_ip_from 127.0.0.1;"
    echo "set_real_ip_from ::1;"
    echo "real_ip_header CF-Connecting-IP;"; } > "$CF_REALIP"
  echo "Cloudflare ranges: $(wc -l < "$CF_RANGES")"
else
  echo "WARNING: could not fetch Cloudflare's address ranges, keeping the current ones"
fi

MIRROR_CONF=/etc/nginx/ipv4explorer-mirror.conf
write_nginx() {
  local tls_conf="" v4_tls="" cf_only="" mirror=""
  if [ -s "$CERT" ] && [ -s "$KEY" ]; then
    chmod 600 "$KEY"
    tls_conf="    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    ssl_certificate $CERT;
    ssl_certificate_key $KEY;
    ssl_protocols TLSv1.2 TLSv1.3;"
  fi
  local cf_geo=""
  if [ -s "$CF_RANGES" ] && [ -s "$CF_REALIP" ]; then
    # connections from Cloudflare (and the server itself, for its checks)
    cf_geo="geo \$realip_remote_addr \$from_cloudflare {
    default 0;
    127.0.0.1 1;
    ::1 1;
    include $CF_RANGES;
}
"
    # logs and the app see the visitor's address; anything else is refused
    cf_only="    include $CF_REALIP;
    if (\$from_cloudflare = 0) {
        return 403;
    }"
  fi
  cat > /etc/nginx/sites-available/ipv4explorer <<NGINX_MAIN
upstream ipv4explorer_app {
    include /etc/nginx/ipv4explorer-upstream.conf;
}

$cf_geo
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    # the Cloudflare tunnel connector (route: http://localhost:8080)
    listen 127.0.0.1:8080;
$tls_conf
    server_name _;
$cf_only
NGINX_MAIN
  cat >> /etc/nginx/sites-available/ipv4explorer <<'NGINX_PROXY'

    location / {
        proxy_pass http://ipv4explorer_app;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}
NGINX_PROXY
  [ -n "$V4_HOST" ] || return 0
  # IPv4-only hostname: only answers the visitor's address on /ip
  if [ -s "$LE_LIVE/fullchain.pem" ]; then
    v4_tls="    listen 443 ssl;
    listen [::]:443 ssl;
    ssl_certificate $LE_LIVE/fullchain.pem;
    ssl_certificate_key $LE_LIVE/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;"
  fi
  [ -s "$MIRROR_CONF" ] && mirror="    include $MIRROR_CONF;"
  cat >> /etc/nginx/sites-available/ipv4explorer <<NGINX_V4

server {
    listen 80;
    listen [::]:80;
$v4_tls
    server_name $V4_HOST;

    location /.well-known/acme-challenge/ {
        root $LE_WEBROOT;
    }
    location = /ip {
        default_type text/plain;
        add_header Access-Control-Allow-Origin "*" always;
        add_header Cache-Control "no-store" always;
        return 200 \$remote_addr;
    }
$mirror
    location / {
        return 404;
    }
}
NGINX_V4
}

if [ -s "$CERT" ] && [ -s "$KEY" ]; then
  echo "Origin certificate found: enabling HTTPS"
else
  echo "No origin certificate in $CERT: HTTP only (Cloudflare SSL mode must be Flexible)"
fi
mkdir -p "$LE_WEBROOT"
# The other machines of the tunnel (deploy/pc) copy the data of this one, so
# that they serve the same tiles (same tile version, same Cloudflare cache).
# They prove they belong to the tunnel with a key derived from its token; the
# file is only readable by root.
TUNNEL_TOKEN="$(conf TUNNEL_TOKEN)"
if [ -n "$TUNNEL_TOKEN" ] && [ -n "$V4_HOST" ]; then
  MIRROR_KEY="$(printf 'ipv4explorer-mirror:%s' "$TUNNEL_TOKEN" | sha256sum | cut -d' ' -f1)"
  ( umask 077; cat > "$MIRROR_CONF" <<MIRROR
    # data files for the other connectors of the tunnel (deploy/pc/run.sh)
    location ~ ^/mirror/(IP2LOCATION-LITE-DB1\.CSV|IP2LOCATION-LITE-ASN\.CSV|nro-ipv4\.txt)\$ {
        if (\$http_x_mirror_key != "$MIRROR_KEY") {
            return 403;
        }
        default_type application/octet-stream;
        alias $APP_DIR/\$1;
    }
    location = /mirror/ipv4-address-space.csv {
        if (\$http_x_mirror_key != "$MIRROR_KEY") {
            return 403;
        }
        default_type application/octet-stream;
        alias $APP_DIR/build-tiles/ipv4-address-space.csv;
    }
MIRROR
  )
  unset MIRROR_KEY
  # nginx reads the data files (world-readable) through the app's home: let it
  # through, without listing it
  chmod o+x "$APP_HOME"
else
  rm -f "$MIRROR_CONF"
fi
unset TUNNEL_TOKEN
write_nginx
rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/ipv4explorer /etc/nginx/sites-enabled/ipv4explorer
nginx -t
systemctl reload nginx

if [ -n "$V4_HOST" ] && [ ! -s "$LE_LIVE/fullchain.pem" ]; then
  if [ -n "$LE_EMAIL" ]; then
    echo "Requesting a Let's Encrypt certificate for $V4_HOST"
    certbot certonly --webroot -w "$LE_WEBROOT" -d "$V4_HOST" \
      --email "$LE_EMAIL" --agree-tos --non-interactive --no-eff-email
    write_nginx
    nginx -t
    systemctl reload nginx
  else
    echo "V4_HOST is set but LE_EMAIL is not: no certificate, $V4_HOST serves HTTP only"
  fi
fi
if [ -n "$V4_HOST" ]; then
  # reload nginx when certbot renews the certificate
  mkdir -p /etc/letsencrypt/renewal-hooks/deploy
  printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
  chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
fi

echo "==> Cloudflare tunnel"
# a connector of the tunnel shared with other machines (deploy/pc): Cloudflare
# sends each visitor to an available connector, so this one takes over when
# the others are off
TUNNEL_TOKEN="$(conf TUNNEL_TOKEN)"
if [ -n "$TUNNEL_TOKEN" ]; then
  if ! command -v cloudflared >/dev/null; then
    mkdir -p --mode=0755 /usr/share/keyrings
    curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
    echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
      > /etc/apt/sources.list.d/cloudflared.list
    apt-get update -q
    apt-get install -yq cloudflared
  fi
  # the token is only readable by root: systemd passes it to the connector
  printf 'TUNNEL_TOKEN=%s\n' "$TUNNEL_TOKEN" > /etc/ipv4explorer-tunnel.env
  chmod 600 /etc/ipv4explorer-tunnel.env
  cat > /etc/systemd/system/ipv4explorer-tunnel.service <<EOF
[Unit]
Description=IPv4 Explorer Cloudflare tunnel connector
After=network-online.target nginx.service
Wants=network-online.target

[Service]
EnvironmentFile=/etc/ipv4explorer-tunnel.env
ExecStart=/usr/bin/cloudflared tunnel --no-autoupdate run
Restart=always
RestartSec=5
DynamicUser=true
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --quiet ipv4explorer-tunnel.service
  systemctl restart ipv4explorer-tunnel.service
  echo "Tunnel connector: $(systemctl is-active ipv4explorer-tunnel.service)"
else
  echo "No TUNNEL_TOKEN in $ENV_FILE: no tunnel connector"
fi
unset TUNNEL_TOKEN

echo "==> New version"
# start it next to the running one, then switch nginx to it
"$APP_DIR/deploy/switch-app.sh"
if [ -f /etc/systemd/system/ipv4explorer.service ] && ! systemctl is-active --quiet ipv4explorer.service; then
  rm -f /etc/systemd/system/ipv4explorer.service
  systemctl daemon-reload
fi

echo "==> Firewall"
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

echo "==> Check"
for i in $(seq 1 90); do  # loading the data takes ~20 s
  curl -fs -o /dev/null http://127.0.0.1/ && break
  sleep 1
done
curl -s -o /dev/null -w "Home page: HTTP %{http_code} (expected 200)\n" http://127.0.0.1/ || true
curl -s -o /dev/null -w "Injection test /whois/1;1;1;1: HTTP %{http_code} (expected 204)\n" "http://127.0.0.1/whois/1;1;1;1" || true
curl -s -o /dev/null -w "Data freshness /health: HTTP %{http_code} (200 = up to date, 503 = stale data)\n" http://127.0.0.1/health || true
if [ -n "$V4_HOST" ]; then
  curl -s -m 10 -o /dev/null -w "IPv4 lookup https://$V4_HOST/ip: HTTP %{http_code} (expected 200)\n" "https://$V4_HOST/ip" || true
fi
echo "Done. Logs: journalctl -u ipv4explorer -f"
