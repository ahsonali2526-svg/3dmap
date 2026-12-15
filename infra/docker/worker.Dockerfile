# syntax=docker/dockerfile:1
#
# @pk3d/worker image: the BullMQ worker (feed polling, history, build jobs).
#
# Build from the repository root:
#   docker build -f infra/docker/worker.Dockerfile -t pk3d-worker .
#
# The first two stages are identical to api.Dockerfile on purpose, so BuildKit
# builds them once and both images share the cached layers.
#
# Behind a TLS-inspecting proxy, hand the extra CA bundle to the build as a
# BuildKit secret (it is used during the build only and never stored in a layer):
#   docker build --secret id=extra_ca,src=/path/to/ca-bundle.crt ...

ARG NODE_IMAGE=node:24-trixie-slim

# ---------------------------------------------------------------------------
# base: Node 24 LTS + the pnpm version pinned in package.json ("packageManager")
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
# build: install from the lockfile, bundle, and cut a production-only folder
# ---------------------------------------------------------------------------
FROM base AS build
# Layer 1: download every package named in the lockfile. Re-used until the
# lockfile changes, whatever happens to the sources.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=secret,id=extra_ca \
    --mount=type=cache,id=pk3d-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/extra_ca ]; then \
      export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca SSL_CERT_FILE=/run/secrets/extra_ca; \
    fi \
    && pnpm fetch --store-dir /pnpm/store
# Layer 2: sources, then an offline install of just what the worker needs.
COPY . .
RUN --mount=type=cache,id=pk3d-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm/store \
      --filter "@pk3d/worker..."
RUN pnpm --filter @pk3d/worker run build
# "pnpm deploy" writes a folder with the package and only its production
# dependencies (versions taken from the workspace lockfile), with no links back
# into the workspace. It re-checks the supply-chain policy (minimum release age)
# against registry metadata, so this step needs the network.
RUN --mount=type=secret,id=extra_ca \
    --mount=type=cache,id=pk3d-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/extra_ca ]; then \
      export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca SSL_CERT_FILE=/run/secrets/extra_ca; \
    fi \
    && pnpm --filter @pk3d/worker deploy --prod --store-dir /pnpm/store /out/worker \
    && rm -rf /out/worker/src /out/worker/test /out/worker/*.config.ts /out/worker/tsconfig.json

# ---------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app/worker
COPY --from=build --chown=node:node /out/worker /app/worker
COPY --chown=node:node infra/docker/worker-healthcheck.mjs /app/worker/healthcheck.mjs
# The official image's unprivileged user (uid 1000).
USER node
# The worker serves no HTTP. Its health is the system heartbeat job it runs
# every 15 s: the check passes while a recent heartbeat exists in Valkey.
HEALTHCHECK --interval=30s --timeout=10s --start-period=45s --retries=3 \
  CMD ["node", "healthcheck.mjs"]
# Node runs as PID 1 and handles SIGTERM itself (running jobs finish first).
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
