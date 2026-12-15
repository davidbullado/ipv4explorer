# IPv4 Explorer for a second machine behind the same Cloudflare tunnel as the
# droplet: the site and its tunnel connector in one container
# (see deploy/pc/README.md).
ARG CLOUDFLARED_VERSION=latest
FROM cloudflare/cloudflared:${CLOUDFLARED_VERSION} AS cloudflared

FROM node:22-bookworm-slim
# netbase: /etc/services, without which whois cannot find its port
RUN apt-get update \
 && apt-get install -y --no-install-recommends wget unzip whois netbase curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

# the tunnel route is http://localhost:8080 for every connector: inside this
# container, that is the site itself
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
# data (IP2Location, IANA, NRO): copied from the droplet (deploy/pc/run.sh)
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
CMD ["/app/deploy/pc/run.sh"]
