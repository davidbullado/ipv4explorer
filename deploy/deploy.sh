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

# The second machine behind the tunnel (deploy/pc), when it runs here: rebuild
# it with the code just deployed, so that both serve the same tile version.
PC_COMPOSE="$(dirname "$0")/pc/compose.yaml"
if command -v docker >/dev/null && [ -n "$(docker compose -f "$PC_COMPOSE" ps -q 2>/dev/null)" ]; then
  if [ -n "$(git status --porcelain --untracked-files=no)" ] || ! git diff --quiet HEAD "$COMMIT" --; then
    echo "==> Second machine NOT rebuilt: this checkout differs from production ${COMMIT:0:7}"
  else
    echo "==> Rebuilding the second machine"
    docker compose -f "$PC_COMPOSE" up -d --build --quiet-pull
  fi
fi
