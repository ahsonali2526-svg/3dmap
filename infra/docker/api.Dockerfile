# syntax=docker/dockerfile:1
#
# @pk3d/api image: the Fastify server plus the database CLIs (migrate, seed).
#
# Build from the repository root:
#   docker build -f infra/docker/api.Dockerfile -t pk3d-api .
#
# The image holds two self-contained folders:
#   /app/api  the bundled server (dist/) and its production node_modules
#   /app/db   packages/db (SQL migrations, migrate and seed CLIs, run with tsx)
# Shipping the migrations inside the API image means the schema a release
# expects always travels with that release; the compose "migrate" service runs
# this same image with a different command.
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
# build: install from the lockfile, bundle, and cut production-only folders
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
# Layer 2: sources, then an offline install of just what the API needs.
COPY . .
RUN --mount=type=cache,id=pk3d-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm/store \
      --filter "@pk3d/api..." --filter "@pk3d/db..."
RUN pnpm --filter @pk3d/api run build
# "pnpm deploy" writes a folder with the package and only its production
# dependencies (versions taken from the workspace lockfile), with no links back
# into the workspace. It re-checks the supply-chain policy (minimum release age)
# against registry metadata, so this step needs the network.
RUN --mount=type=secret,id=extra_ca \
    --mount=type=cache,id=pk3d-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/extra_ca ]; then \
      export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca SSL_CERT_FILE=/run/secrets/extra_ca; \
    fi \
    && pnpm --filter @pk3d/api deploy --prod --store-dir /pnpm/store /out/api \
    && pnpm --filter @pk3d/db deploy --prod --store-dir /pnpm/store /out/db \
    && rm -rf /out/api/src /out/api/test /out/api/*.config.ts /out/api/tsconfig.json \
              /out/db/test /out/db/*.config.ts /out/db/tsconfig.json

# ---------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=3000
WORKDIR /app/api
COPY --from=build --chown=node:node /out/api /app/api
COPY --from=build --chown=node:node /out/db /app/db
# The official image's unprivileged user (uid 1000).
USER node
EXPOSE 3000
# Liveness only: the process answers. Readiness (/api/ready) also needs
# PostgreSQL and Valkey and is what Caddy and deploy scripts should poll.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.API_PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Node runs as PID 1 and handles SIGTERM itself (graceful shutdown in src/index.ts).
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
