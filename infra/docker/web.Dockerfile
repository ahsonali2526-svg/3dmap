# syntax=docker/dockerfile:1
#
# @pk3d/web image: the built React app served by Caddy, which is also the one
# public entry point of the stack (TLS, compression, security headers, and the
# reverse proxy for /api and /ws). Configuration: infra/caddy/Caddyfile.
#
# Build from the repository root:
#   docker build -f infra/docker/web.Dockerfile -t pk3d-web .
#
# Behind a TLS-inspecting proxy, hand the extra CA bundle to the build as a
# BuildKit secret (it is used during the build only and never stored in a layer):
#   docker build --secret id=extra_ca,src=/path/to/ca-bundle.crt ...

ARG NODE_IMAGE=node:24-trixie-slim
# "2-alpine" resolved to Caddy 2.11.9 when this was written (2026-12-15). Pin
# an exact version here (for example 2.11.9-alpine) for fully repeatable builds.
ARG CADDY_IMAGE=caddy:2-alpine

# ---------------------------------------------------------------------------
# base: Node 24 LTS + the pnpm version pinned in package.json ("packageManager")
# (identical to api.Dockerfile, so the layers are shared)
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ENV CI=true \
    PNPM_HOME=/pnpm \
    TURBO_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /repo
COPY package.json ./
# pnpm's docs advise against Corepack; install the exact pinned version instead.
RUN --mount=type=secret,id=extra_ca \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi \
    && npm install --global --no-fund --no-audit --no-update-notifier \
         "$(node -p "require('./package.json').packageManager.split('+')[0]")" \
    && pnpm --version

# ---------------------------------------------------------------------------
# build: the static site (apps/web/dist)
# ---------------------------------------------------------------------------
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=secret,id=extra_ca \
    --mount=type=cache,id=pk3d-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/extra_ca ]; then \
      export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca SSL_CERT_FILE=/run/secrets/extra_ca; \
    fi \
    && pnpm fetch --store-dir /pnpm/store
COPY . .
RUN --mount=type=cache,id=pk3d-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm/store \
      --filter "@pk3d/web..."
# Only VITE_* variables reach the browser bundle, and they are public by
# definition. Both are optional: an empty DSN leaves error reporting off.
ARG VITE_SENTRY_DSN=""
ARG VITE_SENTRY_ENVIRONMENT=""
ENV VITE_SENTRY_DSN=${VITE_SENTRY_DSN} \
    VITE_SENTRY_ENVIRONMENT=${VITE_SENTRY_ENVIRONMENT}
RUN pnpm --filter @pk3d/web run build \
    # Source maps are for the error tracker, not for visitors.
    && find apps/web/dist -name '*.map' -delete

# ---------------------------------------------------------------------------
# runtime: Caddy, unprivileged
# ---------------------------------------------------------------------------
FROM ${CADDY_IMAGE} AS runtime
# The official image runs as root and gives its binary the cap_net_bind_service
# file capability. Here Caddy runs as an ordinary user on unprivileged ports
# (8080/8443, see the Caddyfile) and the stack drops every capability, under
# which a binary that still asks for one refuses to start. Re-creating the file
# drops that attribute.
# /data holds certificates and ACME account keys (keep it on a volume);
# /config holds Caddy's autosaved state.
RUN addgroup -S -g 1001 caddy \
    && adduser -S -D -H -u 1001 -G caddy caddy \
    && cp /usr/bin/caddy /usr/bin/caddy.plain \
    && mv -f /usr/bin/caddy.plain /usr/bin/caddy \
    && mkdir -p /data /config /srv /mapdata \
    && chown -R caddy:caddy /data /config
COPY infra/caddy/Caddyfile infra/caddy/mapdata.caddy /etc/caddy/
COPY --from=build /repo/apps/web/dist /srv
RUN caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
USER caddy
EXPOSE 8080 8443 8443/udp
# A loopback-only listener defined in the Caddyfile; independent of the site
# address, so it works with and without TLS.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=4 \
  CMD ["wget", "--quiet", "--tries=1", "--spider", "http://127.0.0.1:8081/healthz"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
