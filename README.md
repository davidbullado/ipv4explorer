# IPv4 Explorer

An IPv4 address is a 32-bit number, so there are exactly 4,294,967,296 of them.
IPv4 Explorer shows all of them on one zoomable map, and who is in charge of
each block, the way a world map shows countries: from the whole Internet down
to a single address.

**Try it: [ipv4.dev.sarl](https://ipv4.dev.sarl/)**

![The whole IPv4 space, colored by the registry managing each block](docs/screenshots/map.png)

## Reading the map

Every square is a block of consecutive addresses, and each zoom level splits it
into four. At zoom 4 a tile is a /8 (16.7 million addresses); at the deepest
zoom, a single address. The scale on the left shows the size of a tile.

The color shows the regional registry managing the block (ARIN, RIPE NCC,
APNIC, LACNIC, AFRINIC), or IANA for the reserved ranges. Diagonal stripes
mark legacy blocks, assigned by IANA before the registries existed and still
held by their original owner: the US Department of Defense (twelve /8s),
Apple, Ford... Zoom in and the organisations, networks (ASN) and countries
appear.

## Features

**Search** an IP address, a block (`8.8.0.0/16`), a domain name, a network by
number (`AS15169`) or by name (`google`), or a country. Every block it holds is
highlighted. Networks with the same name are grouped: the 167 networks of the
US Department of Defense light up together. A search can be exported as an
image of the whole map, with a title and the number of addresses, and the
camera button saves the part of the map on screen.

![The 167 networks of the US Department of Defense highlighted](docs/screenshots/search.png)

**Click a block** to see its range, size, registry, countries and networks,
with the share of addresses each one holds. The page address keeps the
selection, so it can be shared.

![A /20 of GitHub selected](docs/screenshots/block.png)

**Whois**: the official registration record, from the registry managing the
address, or from another server of your choice (RIPE, APNIC, RADb...).

![The whois record of a GitHub address](docs/screenshots/whois.png)

**Statistics**: the largest networks and organisations, the countries and the
registries with the most addresses, and the addresses still available in each
registry's pool. A click highlights them on the map.

![The organisations announcing the most IPv4 addresses](docs/screenshots/stats.png)

**Two layouts**: the original Z-order curve, where the first address of a tile
is always at its top-left corner, and the Hilbert curve, where consecutive
blocks always touch each other.

![The same map with the Hilbert layout](docs/screenshots/hilbert.png)

**You are here**: your own address on the map, with a button that zooms down
to it (over IPv6, the page asks an IPv4-only host for your IPv4 address).

## How it works

- The server (Express, TypeScript) draws the map as SVG tiles, displayed with
  [Leaflet](https://leafletjs.com). Tile URLs carry a version computed from the
  data and the code, so Cloudflare and browsers keep them until either
  changes.
- Data, refreshed daily by the server:
  - [IANA IPv4 Address Space Registry](https://www.iana.org/assignments/ipv4-address-space/):
    the designation of each /8;
  - [NRO delegated statistics](https://www.nro.net/about/rirs/statistics/):
    the registry of every allocated range, following transfers between
    registries;
  - [IP2Location LITE](https://lite.ip2location.com) DB1 and ASN: the country
    and network of each address.
- Whois records are fetched live from the registries.

## Running it locally

Node.js 22 and a free [IP2Location LITE](https://lite.ip2location.com) account
(for its download token) are needed.

```bash
npm ci
IP2LOCATION_TOKEN=your-token ./refresh_ip2location.sh
npm run build
npm start
```

The site answers on http://localhost:3000 (`PORT` changes it). `npm test` runs
the tests.

## Deployment

- [`deploy/setup-droplet.sh`](deploy/setup-droplet.sh) installs or updates the
  site on an Ubuntu 24.04 server behind Cloudflare (nginx, systemd, daily data
  refresh, deploys without interruption); [`deploy/deploy.sh`](deploy/deploy.sh)
  runs it on the server.
- [`deploy/pc`](deploy/pc/README.md): a second machine behind the same
  Cloudflare tunnel, serving exactly the same site.

## Privacy

No accounts, no cookies, no analytics, and no resource loaded from another
site: fonts, icons and flags are served by the site itself. Server logs are
kept 14 days. Details in the About panel of the site.

## License and data

Copyright (C) 2026 David Bullado

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU Affero General Public License as published by the Free
Software Foundation, either version 3 of the License, or (at your option) any
later version. See [LICENSE](LICENSE).

The license covers this code, not the data, which keeps its own terms.
This site or product includes IP2Location LITE data available from
[https://lite.ip2location.com](https://lite.ip2location.com), licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
