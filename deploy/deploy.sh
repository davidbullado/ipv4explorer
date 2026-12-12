#!/bin/bash
# Deploy the production branch on the droplet: download the latest setup
# script from GitHub and run it there (update, build, restart).
#
# The server address is not stored in this public repository (it is behind
# Cloudflare): define an SSH alias in ~/.ssh/config, for example
#
#   Host ipv4explorer
#       HostName <droplet IP>
#       User root
#
# or set DEPLOY_HOST=user@host.
set -euo pipefail

HOST="${DEPLOY_HOST:-ipv4explorer}"
SETUP_URL="https://raw.githubusercontent.com/davidbullado/ipv4explorer/production/deploy/setup-droplet.sh"

echo "==> Deploying production on $HOST"
ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST" \
  "curl -fsSL '$SETUP_URL' -o setup.sh && bash setup.sh"
