# IPv4 Explorer on a second machine (Cloudflare tunnel)

The droplet and this machine are two connectors of the same Cloudflare
tunnel. Cloudflare sends each visitor to an available connector; when this
machine is off, the droplet serves everyone.

One container runs the site and its connector. It serves exactly the same
site as the droplet: the code is rebuilt by each `deploy/deploy.sh`, and the
data is a copy of the droplet's (checked every 5 minutes, and the site
restarts when it changes), so both machines have the same tile version and
share the tiles warmed in Cloudflare's cache. The connector is only up while
the site answers, so visitors never reach a site that is still loading.

## 1. Tokens

Create `deploy/pc/.env` (not in git):

    TUNNEL_TOKEN=...        # the token of the "docker run ... --token" command

The droplet hands its data only to the machines of the tunnel: the request
carries a key derived from this token. Optional, `IP2LOCATION_TOKEN=...` lets
the container download its own data when it starts without any and the
droplet cannot be reached (its tile version then differs until the next copy).

## 2. Start

    sudo systemctl enable --now docker
    cd deploy/pc
    docker compose up -d --build
    docker compose logs -f      # "site ready after ...s", then the connector

The first start copies the data from the droplet (about 150 MB). After a
deploy, `deploy/deploy.sh` rebuilds the container when it runs on this
machine; otherwise, `docker compose up -d --build` again.

## 3. The droplet

Add the same token to `/etc/ipv4explorer.env` on the droplet:

    TUNNEL_TOKEN=...

then deploy: the setup installs cloudflared, starts its connector, and
publishes its data for the other machines on `V4_HOST` (`/mirror/`).

## 4. Cloudflare

Only once both connectors show as connected (Networks > Tunnels):

1. In DNS, delete the proxied A record of `ipv4.dev.sarl`
   (keep `v4.ipv4.dev.sarl`, DNS only).
2. In the tunnel, add a public hostname: `ipv4.dev.sarl`, service
   `HTTP`, URL `localhost:8080`.

To go back: delete the public hostname and recreate the A record
(138.68.174.78, proxied).
