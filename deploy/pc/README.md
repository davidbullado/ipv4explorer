# IPv4 Explorer on a second machine (Cloudflare tunnel)

The droplet and this machine are two connectors of the same Cloudflare
tunnel. Cloudflare sends each visitor to an available connector; when this
machine is off, the droplet serves everyone.

One container runs the site and its connector. It downloads the data at
start and every night at 05:00; the connector is only up while the site
answers, so visitors never reach a site that is still loading.

## 1. Tokens

Create `deploy/pc/.env` (not in git):

    IP2LOCATION_TOKEN=...   # the same as on the droplet
    TUNNEL_TOKEN=...        # the token of the "docker run ... --token" command

## 2. Start

    sudo systemctl enable --now docker
    cd deploy/pc
    docker compose up -d --build
    docker compose logs -f      # "site ready after ...s", then the connector

The first start downloads the data (a few minutes). Update after a
`git pull`: `docker compose up -d --build` again.

## 3. The droplet

Add the same token to `/etc/ipv4explorer.env` on the droplet:

    TUNNEL_TOKEN=...

then deploy: the setup installs cloudflared and starts its connector.

## 4. Cloudflare

Only once both connectors show as connected (Networks > Tunnels):

1. In DNS, delete the proxied A record of `ipv4.dev.sarl`
   (keep `v4.ipv4.dev.sarl`, DNS only).
2. In the tunnel, add a public hostname: `ipv4.dev.sarl`, service
   `HTTP`, URL `localhost:8080`.

To go back: delete the public hostname and recreate the A record
(138.68.174.78, proxied).
