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
REPO_RAW="https://raw.githubusercontent.com/davidbullado/ipv4explorer"

# the setup script of the exact commit on GitHub: the branch URL is cached for
# a few minutes and could serve the previous version right after a push
COMMIT="$(git ls-remote https://github.com/davidbullado/ipv4explorer.git refs/heads/production | cut -f1)"
[ -n "$COMMIT" ] || { echo "Cannot find the production branch on GitHub"; exit 1; }
SETUP_URL="$REPO_RAW/$COMMIT/deploy/setup-droplet.sh"

echo "==> Deploying production ${COMMIT:0:7} on $HOST"
ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST" \
  "curl -fsSL '$SETUP_URL' -o setup.sh && bash setup.sh"
