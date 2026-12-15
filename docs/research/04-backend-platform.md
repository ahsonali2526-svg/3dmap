# 04 - Backend and platform research

Research date: 2026-12-15. Docs research only; no application code.

How each fact was verified (legend used in the tables):

- **npm** = `npm view <pkg> version|time|engines|peerDependencies|dist-tags` against registry.npmjs.org on 2026-12-15.
- **git** = `git ls-remote --tags` on the GitHub repo plus the tag's commit date (`git log -1 --format=%cs`).
- **raw** = file read from raw.githubusercontent.com (default branch) on 2026-12-15.
- **search** = web search result only (secondary; the vendor page itself could not be fetched).
- **UNVERIFIED** = could not be confirmed from a primary source in this session. `sentry.io`, `glitchtip.com`, `hub.docker.com`, `docs.protomaps.com`, `download.geofabrik.de`, `postgresql.org` and most other vendor hosts are not reachable from this session (WebFetch fails DNS; only registry.npmjs.org, github.com and raw.githubusercontent.com work). Allow those hosts to close the gaps listed in section 16.

---

## 0. Decisions at a glance

| Area | Recommendation | Pin |
|---|---|---|
| Runtime | Node.js 24 LTS (Krypton); Node 26 LTS (Lithium) is also supported by everything below | `node:24` (v24.24.0); 26 is v26.15.0 |
| HTTP framework | **Fastify 5** used directly (not NestJS 12) | `fastify@5.12.9` |
| WebSockets | `ws` through `@fastify/websocket`, fan-out across instances with Valkey pub/sub | `ws@8.23.2`, `@fastify/websocket@11.3.8` |
| Queue | BullMQ 6 on Valkey | `bullmq@6.7.14`, `ioredis@6.2.0`, `valkey/valkey:9.2` |
| DB | PostgreSQL 18 + PostGIS 3.7 | `postgis/postgis:18-3.7` |
| Query layer | Drizzle ORM (stable 0.45 line) + raw `sql` for spatial; migrations with drizzle-kit incl. custom SQL | `drizzle-orm@0.45.4`, `drizzle-kit@0.31.11` |
| Auth | better-auth, DB-backed cookie sessions, `admin` plugin + access control for RBAC | `better-auth@1.7.30` |
| Validation + OpenAPI | Zod 4 + `fastify-type-provider-zod` + `@fastify/swagger` (TypeBox 1.x is the equally valid alternative) | `zod@4.6.7`, `fastify-type-provider-zod@7.0.0`, `@fastify/swagger@9.10.0` |
| Tile server | Martin 2.x | `ghcr.io/maplibre/martin:2.1.0` |
| Basemap build | Planetiler -> PMTiles (OpenMapTiles profile; attribution required) | `ghcr.io/onthegomap/planetiler` v0.11.2 |
| OSM -> PostGIS | osm2pgsql flex output (not imposm3) | osm2pgsql 2.3.1 |
| Monorepo | pnpm workspaces + Turborepo | `pnpm@12.29.0`, `turbo@2.11.14` |
| Errors | `@sentry/node` 11 SDK pointed at Sentry SaaS or self-hosted GlitchTip | `@sentry/node@11.27.0` |
| Logging | pino (built into Fastify) | `pino@10.4.0` |

Blockers / things to decide before coding are in section 15; unverified items in section 16.

---

## 1. Node.js and TypeScript baseline

| Item | Value | Source |
|---|---|---|
| Node 24 "Krypton" | LTS since 2025-10-28, maintenance since 2026-10-20, EOL 2028-04-30. Latest tag v24.24.0 | raw `nodejs/Release/main/schedule.json`; git `nodejs/node` |
| Node 26 "Lithium" | released 2026-05-05, LTS since 2026-10-28, maintenance 2027-10-20, EOL 2029-04-30. Latest tag v26.15.0 | same |
| Node 22 "Jod" | maintenance, EOL 2027-04-30 (v22.24.0) | same |
| TypeScript | `latest` = **7.0.2** (modified 2026-12-14); 6.x line ends at 6.0.3; `beta` 7.1.0-beta | npm |

Engine floors that constrain the Node choice (all npm): `vitest@5.1.2` needs `^22.12 || ^24 || >=26`; `helmet@9.0.0` needs `>=22`; `undici@8.14.1` needs `>=22.19`; `kysely@0.29.9` needs `>=22`; `zod-openapi@6.0.3` needs `>=22.14`; `@sentry/node@11.27.0` needs `>=20.19 <22 || >=22.12 <23 || >=23.2`; `ioredis@6.2.0` and `redis@6.4.0` need `>=20`; `prisma@8 RC` needs `^22.18 || ^24.11 || >=26`. Node 20 is therefore not viable; use 24 (or 26).

Gotcha: TypeScript 7 is `latest` on npm, but `@nestjs/schematics@12.0.17` peers `typescript ^6.0.0` and `@nestjs/swagger@12.1.3` peers `typescript ^5.5.0 || ^6.0.0`. Whether drizzle-kit, tsx, tsup and typescript-eslint all work on TS 7.0 is **UNVERIFIED**; pin `typescript` in the pnpm catalog and decide 6.0.3 vs 7.0.2 with a spike.

---

## 2. NestJS 12 vs Fastify 5

### Versions

| Package | Latest | Date | Licence | Notes | Source |
|---|---|---|---|---|---|
| `@nestjs/core` | 12.6.3 | 2026-11-26 (12.0.0 on 2026-08-27) | MIT | engines `node >=20`; packages are ESM-only | npm |
| `@nestjs/platform-fastify` | 12.6.3 | 2026-11-26 | MIT | hard-depends on `fastify@5.12.8`, `@fastify/cors@11.4.3`, `@fastify/middie@9.3.9` | npm |
| `@nestjs/websockets` / `platform-ws` / `platform-socket.io` | 12.6.3 | 2026-11-26 | MIT | platform-ws pins `ws@8.23.0`; platform-socket.io pins `socket.io@4.8.4` | npm |
| `@nestjs/swagger` | 12.1.3 | 2026-11-26 | MIT | node `^20.19 || >=22.12` | npm |
| `@nestjs/bullmq` | 12.0.2 | 2026-11-13 | MIT | | npm |
| `@nestjs/throttler` 6.8.0, `@nestjs/terminus` 12.2.1, `@nestjs/cli` 12.0.15, `nestjs-pino` 5.3.2 (peers Nest ^11.0.8 or ^12.0.2, pino ^10, pino-http ^11) | | | MIT | | npm |
| `fastify` | **5.12.9** | 2026-12-11 | MIT | `next` tag = 6.0.0-alpha.7 (v6 not released) | npm |

Fastify LTS table (raw `fastify/fastify/main/docs/Reference/LTS.md`): v5.0.0 released 2024-09-17, End-of-LTS "TBD", supports Node 20, 22, 24, 26. v6.0.0 release date "TBD", will support Node 24 and 26 only. v4 LTS ended 2025-06-30.

### NestJS 12 breaking changes / gotchas (raw `nestjs/docs.nestjs.com/master/content/migration.md`)

- All core packages ship as **ESM**. A CommonJS app still works via `require(esm)`, which needs Node **20.19+** or **22.12+** (21.x unsupported).
- CLI/schematics (`nest new`, `nest generate`, `nest upgrade`) need Node **22.22.3+, 24.15+ or 26+**, and `@nestjs/schematics` v12 requires **TypeScript 6** as a peer.
- New `nest upgrade` command moves all `@nestjs/*` packages to the v12 major together.
- New first-class Standard Schema support: `@Body({ schema })`, `@Query`, `@Param`, `@RawBody` take a `schema` option; validate with `app.useGlobalPipes(new StandardSchemaValidationPipe())`; responses with `StandardSchemaSerializerInterceptor` + `@SerializeOptions({ schema })`. Same schemas can feed OpenAPI. This makes `nestjs-zod` (5.6.0, peers Nest ^10/^11 only, not 12) unnecessary.
- Other headings in the guide: lifecycle hook ordering changed, `@Optional()` no longer inherited by a redeclared constructor, config module and Terminus changes, webpack deprecated in CLI workflows, NATS v3, GraphQL IDE/subscription transport changes, route conflict diagnostics, machine-readable error codes, structured logging params, native observability support.

### Comparison for this app

| Need | Fastify 5 direct | NestJS 12 (on Fastify adapter) |
|---|---|---|
| REST + schema validation + OpenAPI | Type providers (`@fastify/type-provider-typebox@6.3.1`, `fastify-type-provider-zod@7.0.0`) + `@fastify/swagger@9.10.0` + `@fastify/swagger-ui@6.1.5` | `@nestjs/swagger@12.1.3`; Standard Schema decorators are new in v12 |
| WebSocket push | `@fastify/websocket@11.3.8` (wraps `ws ^8.16`), route option `{ websocket: true }`, handler `(socket, req)`; normal hooks (auth in `preValidation`) run before upgrade | Gateways (`@WebSocketGateway`) over `platform-ws` or `platform-socket.io`; one more abstraction between us and the socket |
| Proxying tile providers | First-party `@fastify/http-proxy@11.7.2` / `@fastify/reply-from@12.9.2` (undici pools), plus `@fastify/caching`, `@fastify/rate-limit@11.3.0` | Same plugins, registered through the adapter; streaming responses bypass Nest interceptors |
| Many workers | Plain BullMQ `Worker` processes in a separate `apps/worker` package; no framework needed | `@nestjs/bullmq@12.0.2` decorators; DI container booted per worker process |
| RBAC | `preHandler` hook + better-auth `auth.api.userHasPermission`; official better-auth Fastify guide exists | Guards + decorators (cleaner declaratively); better-auth integration is the **community** package `@thallesp/nestjs-better-auth@2.8.1`, whose docs say Fastify support is **beta** and whose peers include `express ^5.1.0` |
| Audit log | `onResponse` hook / plugin writing to an `audit_log` table (or enqueueing) | Interceptor |
| Toolchain friction | Free choice of TS 6/7, ESM, tsx | ESM-only packages, TS 6 pin for schematics, decorators + `reflect-metadata` |
| Structure for a larger team | Must be imposed by convention (`@fastify/autoload@6.6.0`, plugins per domain) | Built in (modules, DI, testing module) |

### Recommendation: Fastify 5 directly

Reasons: (1) the two performance-sensitive paths here, tile proxying and WebSocket push, are raw-stream paths where Nest's abstractions add nothing and its interceptors are bypassed; (2) better-auth has a first-party Fastify guide, while the Nest integration is community-maintained with beta Fastify support; (3) Nest on Fastify pins the same `fastify@5.12.8` anyway, so we get the same engine with fewer layers; (4) Nest 12 is 3.5 months old (2026-08-27) and ties tooling to TypeScript 6. Choose NestJS 12 instead only if the team specifically wants DI/modules/guards and accepts the Express adapter for auth or the beta Fastify path.

Fastify plugin set to use (all MIT, npm): `@fastify/websocket@11.3.8`, `@fastify/helmet@13.2.1`, `@fastify/rate-limit@11.3.0`, `@fastify/cors@11.4.3`, `@fastify/cookie@11.1.5`, `@fastify/swagger@9.10.0`, `@fastify/swagger-ui@6.1.5`, `@fastify/http-proxy@11.7.2`, `@fastify/reply-from@12.9.2`, `@fastify/redis@9.0.1`, `@fastify/under-pressure@9.0.6`, `@fastify/sensible@6.0.1`, `@fastify/autoload@6.6.0`, `fastify-plugin@6.0.1`.

Sources: https://www.npmjs.com/package/fastify , https://github.com/fastify/fastify/blob/main/docs/Reference/LTS.md , https://docs.nestjs.com/migration-guide , https://github.com/fastify/fastify-websocket

---

## 3. BullMQ, Redis and Valkey

| Item | Value | Source |
|---|---|---|
| `bullmq` | **6.7.14** (2026-12-12); 6.0.0 released 2026-07-30; MIT; engines `node >=14.18` | npm |
| Redis clients | optional peers: `ioredis >=5`, `redis >=5` (node-redis adapter), `pg >=8` (PostgreSQL backend), `bullmq-otel >=2`. **ioredis is no longer a hard dependency**: install it explicitly | npm |
| `ioredis` | 6.2.0 (2026-12-14; 6.0.0 on 2026-07-31), MIT, node >=20 | npm |
| `redis` (node-redis) | 6.4.0, MIT | npm |
| `@valkey/valkey-glide` | 2.6.0 | npm |
| `iovalkey` | 0.4.0 (2026-07-27), MIT | npm |
| `@bull-board/api` | 9.14.0 | npm |
| Minimum Redis | "**Redis 6.2 or newer** (the default). BullMQ also works with compatible servers such as Valkey and Dragonfly", ElastiCache, MemoryDB, Redis Cluster | raw `taskforcesh/bullmq/master/docs/gitbook/README.md` |
| Other backend | BullMQ 6 ships an optional **PostgreSQL backend** (`createPostgresBackend`, PostgreSQL 13+, same Queue/Worker API). Redis remains "the default and the most battle-tested option" | raw `docs/gitbook/guide/postgresql.md` |

APIs we will use: `Queue`, `Worker`, `QueueEvents`, `FlowProducer`, `queue.upsertJobScheduler()`, `queue.getJobSchedulers()`, `queue.removeJobScheduler()`, deduplication options; adapters `createIORedisClient`, `createNodeRedisClient`, `createValkeyGlideClient`.

Breaking changes v5 -> v6 (raw `docs/gitbook/guide/migrations/migrate-from-v5-to-v6.md`): legacy repeatable jobs removed (`Queue.add(..., { repeat })`, `getRepeatableJobs`, `removeRepeatable*`, `Repeat`) in favour of Job Schedulers; `repeat.utc` replaced by `tz: 'UTC'`; `debounce` replaced by deduplication; `Queue.resume()` must be awaited; flow job ids default to UUIDs; telemetry interface changes.

Production checklist (raw `docs/gitbook/guide/going-to-production.md`): enable persistence, preferably **AOF**; set **`maxmemory-policy noeviction`** ("the only setting that guarantees the correct behavior"); Workers need ioredis `maxRetriesPerRequest: null`; do not use ioredis `keyPrefix` (use BullMQ `prefix`); Queue producers should fail fast, workers wait.

### Redis vs Valkey licence

| | Latest | Licence | Source |
|---|---|---|---|
| Redis | **8.12.2** (tag 2026-12-08) | Redis 8+ is tri-licensed: **RSALv2 or SSPLv1 or AGPLv3** (your choice). Redis 7.2 and earlier remain BSD-3 | raw `redis/redis/unstable/LICENSE.txt`; git |
| Valkey | **9.2.2** (tag 2026-12-08) | **BSD 3-Clause** (Linux Foundation fork of Redis 7.2) | raw `valkey-io/valkey/unstable/COPYING`; git |

Recommendation: **Valkey 9.2**. BSD-3 avoids any AGPL/SSPL review for a self-hosted production system, BullMQ documents Valkey as compatible, and Socket.IO-style pub/sub works unchanged. Note that the cache DB and the queue DB should be separate instances (or at least separate logical configs) because BullMQ requires `noeviction` while a tile cache wants an LRU policy.

Images: Valkey's official images are published at Docker Hub `valkey/valkey` and `ghcr.io/valkey-io/valkey` (raw `valkey-io/valkey-container` README). The Docker official image `redis` is maintained by Redis Ltd (raw `redis/docker-library-redis` README). Exact tag strings (`valkey/valkey:9.2.2-alpine`, `redis:8.12-alpine`) are **UNVERIFIED** because Docker Hub is unreachable; confirm on the registry before pinning.

Sources: https://docs.bullmq.io , https://github.com/taskforcesh/bullmq , https://github.com/redis/redis/blob/unstable/LICENSE.txt , https://github.com/valkey-io/valkey/blob/unstable/COPYING

---

## 4. ORM / query layer for PostGIS

| | Drizzle | Prisma | Kysely |
|---|---|---|---|
| Latest stable | `drizzle-orm@0.45.4` (2026-10-08), `drizzle-kit@0.31.11` (2026-11-20) | `@prisma/client@7.10.1` (2026-10-15) | `kysely@0.29.9` (2026-11-12), node >=22 |
| Pre-release | `1.0.0-rc.6` (2026-11-20) on the `rc` tag for both packages | **8.0.0-rc.43** (2026-12-11) | - |
| Licence | Apache-2.0 (orm), MIT (kit) | Apache-2.0 | MIT |
| PostGIS geometry | Built-in `geometry()` column from `drizzle-orm/pg-core`: `geometry('location', { type: 'point', mode: 'xy' | 'tuple', srid: 4326 })`; GiST via `index().using('gist', col)`. The typed config is `type?: 'point' | (string & {})` and the mapper only parses points (EWKB -> `[x, y]` / `{x, y}`); the generated SQL type is `geometry(point)`. Lines/polygons need `customType` plus `sql\`ST_...\`` | Prisma 7: no PostGIS support; columns must be `Unsupported("geometry")` and are invisible to Prisma Client (raw SQL only). Prisma 8 RC adds `@prisma/orm-extension-postgis` with `postgis.Geometry(srid)` and GeoJSON values (search; RC only) | No built-in geometry; community `kysely-postgis@0.5.4` (peers `kysely ^0.28.14`, so it does **not** yet declare support for 0.29) |
| Migrations | `drizzle-kit generate` / `migrate`; `drizzle-kit generate --custom` for hand-written SQL. Drizzle does **not** create the extension: add `CREATE EXTENSION postgis;` in a custom migration | Prisma Migrate; spatial indexes/columns via hand-edited SQL in v7 | Bring your own (Kysely `Migrator`, plain TS files) |
| Zod integration | `drizzle-zod@0.8.3` (zod ^3.25 or ^4) | generators | none |

Gotchas:

- `npm install prisma` currently installs a **release candidate**: the `prisma` CLI's `latest` dist-tag is `8.0.0-rc.43` while `@prisma/client` `latest` is `7.10.1` (7.10.1 is on the CLI's `prev` tag). Pin explicitly if Prisma is ever used.
- Drizzle 1.0 is still RC; the docs warn that `getColumns` exists from `1.0.0-beta.2` and pre-1 versions use `getTableColumns`. better-auth peers `drizzle-orm ^0.45.2 || >=1.0.0-rc.1 <2`, so either line works with auth.
- Drivers: `pg@8.23.1` (MIT), `postgres@4.3.0` (Unlicense).

Recommendation: **Drizzle 0.45.x** for schema, migrations and ordinary CRUD, with a small in-house `customType` for `geometry(Geometry, 4326)` (GeoJSON in / `ST_AsGeoJSON` out) and raw `sql` for spatial predicates and MVT functions. All PostGIS DDL (extension, GiST indexes on non-point columns, Martin function sources) goes in custom SQL migrations. Kysely is the fallback if the team prefers a pure query builder. Prisma is not recommended: stable v7 cannot see geometry columns and v8 is not GA.

Sources: https://orm.drizzle.team/docs/guides/postgis-geometry-point , https://github.com/drizzle-team/drizzle-orm/blob/main/drizzle-orm/src/pg-core/columns/postgis_extension/geometry.ts , https://www.prisma.io/docs/orm/v7/prisma-schema/data-model/unsupported-database-features , https://www.prisma.io/docs/orm/extensions/postgis , https://www.npmjs.com/package/kysely-postgis

---

## 5. Auth

| Option | Latest | Status in Dec 2026 | Source |
|---|---|---|---|
| **better-auth** | 1.7.30 (2026-12-12), MIT; `beta` 1.8.0-beta.13 | Actively released (git tags v1.7.29, v1.7.30 this month) | npm, git |
| lucia | 3.2.2 (last publish 2025-06-06) | **Deprecated** on npm: "This package has been deprecated. Please see https://lucia-auth.com/lucia-v3/migrate". Lucia is now a learning resource, not a library. Its companion `oslo` is also deprecated in favour of `@oslojs/*` (`@oslojs/crypto@1.0.1`), `arctic@3.7.0` | npm deprecation message; search |
| passport | 0.7.0 (registry modified 2025-01-10), `passport-jwt@4.0.1` | Not deprecated but effectively dormant; no release in ~2 years | npm |
| JWT libs | `jose@6.3.1` (2026-12-08), `jsonwebtoken@9.0.3` (2026-07-08), `@fastify/jwt@10.2.9` | maintained | npm |
| Password hashing | `argon2@0.45.3` (2026-12-12, MIT, node >=16.17), `@node-rs/argon2@2.2.2` (2026-10-06) | maintained | npm |
| Authorisation helper | `@casl/ability@7.1.4` | maintained | npm |

better-auth details (raw `better-auth/better-auth/main/docs/content/docs/...`):

- Fastify integration is an official guide: catch-all route `fastify.route({ method: ['GET','POST'], url: '/api/auth/*' })` that converts the request with `fromNodeHeaders` (from `better-auth/node`) and calls `auth.handler(req)`; requires ESM; set `trustedOrigins` and `@fastify/cors` with credentials.
- Sessions: server-side `session_token` cookie backed by a session table; default expiry 7 days with `session.expiresIn` / `session.updateAge`; optional `session.cookieCache` (strategies `compact`, `jwt`, `jwe`); optional `secondaryStorage` (e.g. Valkey) for sessions; stateless mode exists. Caveat documented: with `cookieCache` on, revoked sessions can stay valid on other devices until the cache `maxAge` expires.
- RBAC: `admin` plugin (`setRole`, ban/unban, list/revoke sessions, impersonation) with custom access control: `createAccessControl(statement)` from `better-auth/plugins/access`, roles built from it, server check `auth.api.userHasPermission({ body: { userId | role, permissions } })`, client `authClient.admin.hasPermission(...)`. Options `defaultRole`, `adminRoles`. Without custom access control only `admin` and `user` roles exist.
- Peers accept `drizzle-orm ^0.45.2 || >=1.0.0-rc.1 <2`, `drizzle-kit >=0.31.4`, `pg ^8`, Prisma 5-7.
- Default password hash algorithm and how to swap in argon2id: **UNVERIFIED** (not read this session; check the `emailAndPassword.password.hash/verify` docs before relying on it).

Sessions vs JWT: use **server-side sessions in an httpOnly, Secure, SameSite cookie**. We need instant revocation (role change, ban, audit requirements) and the WebSocket upgrade request carries the cookie automatically, so the socket can be authenticated in the Fastify `preValidation` hook with the same session lookup. JWTs only where a non-browser client or the tile proxy needs a short-lived bearer token (better-auth `jwt()` plugin exposes JWKS).

Recommendation: **better-auth 1.7.x + admin plugin + Drizzle adapter + Valkey secondary storage**; roles e.g. `viewer`, `analyst`, `operator`, `admin` defined once with `createAccessControl` and enforced in a Fastify `preHandler`. Lucia is out; passport is not worth adopting new.

Sources: https://www.better-auth.com/docs/integrations/fastify , https://www.better-auth.com/docs/plugins/admin , https://www.better-auth.com/docs/concepts/session-management , https://lucia-auth.com/lucia-v3/migrate , https://www.npmjs.com/package/lucia

---

## 6. Validation and OpenAPI

| Package | Latest | Notes | Source |
|---|---|---|---|
| `zod` | 4.6.7 (2026-12-12; 4.0.0 on 2025-07-09), MIT | | npm |
| `fastify-type-provider-zod` | 7.0.0 (2026-06-24), MIT | peers `fastify ^5.5.0`, `zod >=4.1.5`, `@fastify/swagger >=9.5.1`, `openapi-types ^12.1.3` | npm |
| `typebox` | **1.4.9** (2026-12-10; 1.0.0 on 2025-09-09), MIT | New package name for TypeBox 1.x | npm |
| `@sinclair/typebox` | 0.34.52 (2026-07-16) | legacy 0.34 line under the old name | npm |
| `@fastify/type-provider-typebox` | 6.3.1 (2026-12-07) | depends on `typebox ^1.1.14` (the new package), not `@sinclair/typebox` | npm |
| `zod-openapi` | 6.0.3 (node >=22.14) | | npm |
| `@asteasolutions/zod-to-openapi` | 9.2.0 (2026-12-12) | | npm |
| `@fastify/swagger` / `@fastify/swagger-ui` | 9.10.0 / 6.1.5 | | npm |

Gotcha: TypeBox was renamed. Code and tutorials importing `@sinclair/typebox` target 0.34; the Fastify type provider v6 uses `typebox` 1.x.

Recommendation: **Zod 4** as the single schema language shared between the React frontend (forms, API client types) and the backend, wired with `fastify-type-provider-zod` (`serializerCompiler`, `validatorCompiler`, `jsonSchemaTransform`) into `@fastify/swagger` for OpenAPI 3.1. Choose TypeBox 1.x instead only if validation throughput on hot routes matters more than sharing schemas with the frontend. The exact export names of `fastify-type-provider-zod` v7 are **UNVERIFIED** (README not read this session).

---

## 7. PostgreSQL + PostGIS

| Item | Value | Source |
|---|---|---|
| PostgreSQL 19 | 19.0 tag 2026-11-16; announced 2026-11-19 (search). Brand new | git `postgres/postgres` REL_19_0; search (postgresql.org) |
| PostgreSQL 18 | latest minor **18.7** (tag 2026-11-09) | git REL_18_7 |
| PostGIS | **3.7.0** (tag 2026-10-29); previous line 3.6.4 | git `postgis/postgis` |
| Licence | PostgreSQL Licence; PostGIS GPL-2.0-or-later (licence texts not re-read this session: **UNVERIFIED**, long-standing) | - |

Official image `postgis/postgis` (raw `postgis/docker-postgis/master/README.md`):

- Tags: `postgis/postgis:{14,15,16,17,18,19}-3.7` (Debian trixie) and `...-3.7-alpine` (alpine 3.24); `{16..19}-master` dev images. Images are rebuilt every Monday.
- README recommendation: use **`postgis/postgis:18-3.7`**; `19-3.7` exists "but PostgreSQL 19 is a brand-new major release; for production we still recommend `18-3.7` until 19 has matured". Debian variant is the recommended one.
- Breaking change (2026-10): Debian images moved to **trixie** with PostGIS 3.7; `*-3.5` and `*-3.6` tags are no longer updated. Moving from a bullseye-based `*-3.5` image changes glibc and can corrupt text indexes (reindex / dump-restore).
- From PostGIS 3.7, `address_standardizer` and `postgis_tiger_geocoder` are no longer part of PostGIS; the `*-3.7` images include neither (nor `h3`).
- PG 18+ images: `PGDATA` location changed in the upstream `postgres` image (affects all `postgis/postgis:18-*` and newer); mount the volume per the docker-library postgres README, not at the old `/var/lib/postgresql/data` path without checking. PG 18 images include `io_uring` async I/O, which some container runtimes block.

Compatibility: Martin 2.x needs PostgreSQL >= 15 and PostGIS >= 3.5; osm2pgsql needs PostgreSQL 12+ (14+ strongly recommended) and PostGIS 3.0+. `18-3.7` satisfies both.

Sources: https://github.com/postgis/docker-postgis , https://github.com/postgis/postgis/tags , https://www.postgresql.org/about/news/postgresql-19-released-3449/

---

## 8. Martin tile server

| Item | Value | Source |
|---|---|---|
| Latest | **martin-v2.1.0** (tag commit 2026-12-07). `martin-v2.0.0` is 2026-12-02; before that a 1.x line. Old `v0.18.1` tags are obsolete naming | git `maplibre/martin` |
| Licence | MIT OR Apache-2.0 | raw README, Cargo.toml |
| Image | `ghcr.io/maplibre/martin` ; tags `:<version>`, `:latest`; `:<version>-full` (with server-side style rendering, EGL/Mesa); `:<version>-legacycpu` (static, no AVX2). Stable releases also move `:2` and `:2.1`. linux/amd64 + linux/arm64 | raw `docs/content/run-with-docker.md` |
| Pin | `ghcr.io/maplibre/martin:2.1.0` | same |

HTTP endpoints (raw `docs/content/using.md`):

```
/catalog                                  list of all sources
/{sourceID}                               TileJSON
/{sourceID}/{z}/{x}/{y}                   tiles
/{source1},...,{sourceN}/{z}/{x}/{y}      composite tiles
/sprite/{spriteID}[@2x].{json,png}        sprites (from SVG directories)
/sdf_sprite/{spriteID}[@2x].{json,png}    SDF sprites
/font/{font}/{start}-{end}                glyph ranges (otf/ttf/ttc), comma-separated fallback list allowed
/style/{style}                            style JSON
/style/{style}/{z}/{x}/{y}.{ext}          rendered raster tiles (-full image only)
/ogc, /ogc/...                            OGC API - Tiles
/health                                   200 OK
/_/metrics                                Prometheus metrics
```

Config file (`martin --config config.yaml`; `--save-config` generates one; env expansion `${VAR}` and `${VAR:-default}`; JSON Schema at `https://raw.githubusercontent.com/maplibre/martin/main/schemas/config.json`). Top-level keys we will use, from the generated reference (raw `docs/content/files/generated_config.md`):

```yaml
listen_addresses: 0.0.0.0:3000
base_path: /tiles            # prefix for TileJSON URLs behind our proxy
worker_processes: 8
preferred_encoding: brotli
web_ui: disable
cache: { size_mb: 512, tile_size_mb: 256, expiry: 1h, minzoom: 0, maxzoom: 14 }
cors: { origin: [https://example.org], max_age: 3600 }
postgres:
  connection_string: ${DATABASE_URL}
  pool_size: 20
  default_srid: 4326
  auto_publish: false        # or { tables: { from_schemas: [...] }, functions: { from_schemas: [...] } }
  tables:
    incidents:
      schema: public
      table: incidents
      srid: 4326
      geometry_column: geom
      filter: status <> 'archived'      # CQL2 filter, new style
      properties: { name: text }
  functions: {}              # function sources: (z, x, y [, query json]) returning bytea or (bytea, text hash -> ETag)
pmtiles:
  paths: [/data/pmtiles]     # local dirs are hot-reloaded; also https:// and s3:// URLs
  sources: {}
mbtiles:
  paths: [/data/mbtiles]
sprites:
  paths: [/data/sprites]     # directories of SVGs -> /sprite/<dir>
fonts:
  paths: [/data/fonts]
styles:
  paths: [/data/styles]
```

Function source signature: arguments `z` (or `zoom`), `x`, `y` integers and optional `query json`; return `bytea` or a record `(bytea, text)`; mark `IMMUTABLE STRICT PARALLEL SAFE`; build with `ST_AsMVT` / `ST_AsMVTGeom` / `ST_TileEnvelope`. TileJSON can be patched with a JSON `COMMENT ON TABLE`.

Breaking changes 1.x -> 2.0 (raw `docs/content/migration-guide.md`), relevant to us:

- Requires PostgreSQL **15+** and PostGIS **3.5+** (was 11 / 3.0).
- `DATABASE_URL`, `DEFAULT_SRID`, `PGSSL*` env vars are no longer read implicitly: pass the connection string as a positional arg or `postgres.connection_string` (config can still reference `${DATABASE_URL}`).
- `martin-cp` is now `martin cp`; `mbtiles` tool is released separately.
- Cache settings renamed: `cache_size_mb` -> `cache.size_mb`, `pmtiles.directory_cache_size_mb` -> `pmtiles.directory_cache.size_mb`, etc.
- Web UI served to localhost only by default (`--webui enable-for-all` to open); terminal dashboard on by default.
- PMTiles and MBTiles tiles get a `Cache-Control` header by default.
- Plain `http://` remote sources must opt in; object-storage options renamed (`virtual_hosted_style_request`, `skip_signature`).
- x86_64 binaries require an **x86-64-v3 CPU** (AVX2); use the `-legacycpu` tag on older hosts.
- Docker image: Wolfi packages on `scratch`, **no shell**, runs as `nonroot` uid/gid **65532** (mounted files must be readable by it); built-in `HEALTHCHECK` runs `martin health` (set `MARTIN_HEALTH_URL` if not on port 3000).
- Rendering is not in the default build (use `-full`).

Also new: passthrough sources (proxy an upstream XYZ/TileJSON with headers), GeoJSON sources, MVT <-> MLT conversion (`convert_to_mlt` / `convert_to_mvt`), `DELETE /cache/{source_id}` when `endpoints.purge_cache: true`.

Gotcha: 2.0 is two weeks old. Martin's own compose example still shows `postgis/postgis:17-3.5-alpine`, a tag line the PostGIS image README says is no longer updated.

Sources: https://maplibre.org/martin/ , https://github.com/maplibre/martin/tree/main/docs/content

---

## 9. PMTiles, tippecanoe, Planetiler, OpenMapTiles

| Tool | Latest | Licence | Source |
|---|---|---|---|
| PMTiles spec | **Version 3** ("single-file archive format for tiled data") | spec is public domain per Protomaps basemaps README | raw `protomaps/PMTiles/main/spec/v3/spec.md` |
| `pmtiles` (JS reader) | 4.5.0 (2026-08-10), BSD-3-Clause | | npm |
| `pmtiles` CLI (go-pmtiles) | **v1.31.2** (2026-07-22) | BSD-3 (**UNVERIFIED**, LICENSE not read) | git `protomaps/go-pmtiles` |
| tippecanoe (`felt/tippecanoe`) | latest tag **2.79.0** (2025-07-24); CHANGELOG on `main` already lists 2.82.0 (no tag found) | BSD-2-Clause (**UNVERIFIED**) | git, raw CHANGELOG |
| Planetiler | **v0.11.2** (2026-12-07) | Apache-2.0 (**UNVERIFIED**, LICENSE not read) | git `onthegomap/planetiler` |
| OpenMapTiles schema | v3.16 (also the tag of `openmaptiles/planetiler-openmaptiles`) | code BSD; schema/cartography **CC-BY** | git; raw READMEs |
| Protomaps basemaps | repo tags found: 2.0.0, 2.1.0 (current version **UNVERIFIED**) | code BSD-3, map design CC0, tilesets ODbL | raw `protomaps/basemaps` README |

pmtiles CLI subcommands (`pmtiles show`, `convert`, `extract`, `serve`, `verify`): documented at https://docs.protomaps.com/pmtiles/cli , which was unreachable; exact flags **UNVERIFIED**.

Planetiler usage (raw `onthegomap/planetiler/main/README.md`):

```
docker run -v "$(pwd)/data":/data ghcr.io/onthegomap/planetiler:latest --area=pakistan --output=/data/pakistan.pmtiles
java -Xmx4g -jar planetiler.jar --osm-path=data/pakistan-latest.osm.pbf --output=data/pakistan.pmtiles
```

- `--area=<name>` downloads the Geofabrik extract; `--osm-path` uses a local `.osm.pbf`; `--offline` / `--download=false` forbids downloads; output extension selects `.pmtiles` or `.mbtiles`. Default profile is OpenMapTiles; custom maps via YAML (no Java) or Java profiles.
- Requirements stated: Java **25+** for the jar (README on `main`; whether v0.11.2 has the same floor is **UNVERIFIED**; the Docker image and the bundled-runtime executables avoid the question), at least 1 GB free disk plus 5-10x the `.osm.pbf` size.
- Whether `--area=pakistan` is an accepted area name is **UNVERIFIED**; using `--osm-path` with a pre-downloaded file is safer and reproducible.

OpenMapTiles licence terms (raw READMEs of `openmaptiles/openmaptiles` and `planetiler-openmaptiles`): products using maps derived from the schema must "visibly credit 'OpenMapTiles.org' or reference 'OpenMapTiles' with a link to https://openmaptiles.org/"; for a browsable map the credit goes in the map corner, alongside "(c) OpenStreetMap contributors" (ODbL). The Protomaps basemap schema is the alternative with no schema attribution requirement (CC0 design; OSM attribution still mandatory).

Division of labour: Planetiler for the country basemap from OSM; tippecanoe for our own GeoJSON/FlatGeobuf overlays (admin boundaries, static layers) into PMTiles/MBTiles; Martin serves both plus live PostGIS layers.

Sources: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md , https://github.com/onthegomap/planetiler , https://github.com/felt/tippecanoe , https://github.com/openmaptiles/openmaptiles#license , https://github.com/protomaps/basemaps

---

## 10. osm2pgsql flex vs imposm3

| | osm2pgsql | imposm3 |
|---|---|---|
| Latest | **2.3.1** (2026-07-05) | v0.14.2 (2025-05-12) |
| Licence | GPL-2.0-or-later | Apache-2.0 (binary releases link GEOS, LGPL) |
| Status | Active. Man page: outputs are `pgsql`, `flex`, `null`; "pgsql is the default output still available for backwards compatibility. New setups should use the **flex** output" | README: "actively maintained, with a focus on resolving future incompatibilities ... no capacity for end-user support, and **no new features will be developed** beyond its existing scope" |
| Config | Lua style file (`-O flex -S style.lua`), arbitrary tables/columns/geometry types, `--slim` needed for updates (append mode), `--drop` to discard update tables | YAML/JSON mapping; diff support |
| DB requirement | PostgreSQL 12+ (14+ strongly recommended), PostGIS 3.0+ | (not checked) |
| Source | raw `osm2pgsql-dev/osm2pgsql/master/README.md`, `man/osm2pgsql.md`; git | raw `omniscale/imposm3/master/README.md`; git |

Recommendation: **osm2pgsql 2.3.1 with the flex output**. It is the actively developed tool, the Lua config lets us shape tables exactly for Martin table/function sources (store geometries in 3857 to skip `ST_Transform` in MVT functions, as the Martin docs suggest), and it supports minutely/daily updates via slim mode. Note we only need osm2pgsql for queryable OSM features (search, POIs, roads for analysis); the basemap itself comes from Planetiler without a database.

OSM extract: Geofabrik URL pattern is `https://download.geofabrik.de/asia/pakistan-latest.osm.pbf` (pattern seen via search only; file size and current availability **UNVERIFIED**; licence ODbL).

Sources: https://osm2pgsql.org/doc/manual.html , https://github.com/osm2pgsql-dev/osm2pgsql , https://github.com/omniscale/imposm3

---

## 11. Monorepo: pnpm workspaces + Turborepo

| Tool | Latest | Notes | Source |
|---|---|---|---|
| `pnpm` | **12.29.0** (2026-12-11; 12.0.0 on 2026-08-26; 11.0.0 on 2026-04-28), MIT | `next-13` = 13.0.0-alpha.0. pnpm is now a self-contained executable that can install the runtime (`pnpm runtime set node lts -g`) | npm; raw `pnpm/pnpm.io` docs |
| `turbo` | **2.11.14** (2026-12-15), MIT | | npm, git |
| `@biomejs/biome` 2.6.11, `eslint` 10.17.0, `tsx` 4.23.16, `tsup` 9.0.0, `tsdown` 0.23.10, `vitest` 5.1.2, `@playwright/test` 1.66.0 | | | npm |

Facts:

- pnpm docs say explicitly: "**Do not use Corepack**. It runs pnpm through a Node.js shim on every call." Pin pnpm with the `packageManager` (or `devEngines.packageManager`) field in the root `package.json`; pnpm switches to that version on first use.
- Catalogs: define versions once under `catalog:` in `pnpm-workspace.yaml` and reference with `"dep": "catalog:"`. Use this to keep `zod`, `typescript`, `drizzle-orm` identical across packages.
- Turborepo + Docker: `turbo prune <app> --docker` writes `./out/json` (manifests + lockfile, for the cached install layer) and `./out/full` (sources); multi-stage Dockerfile copies `out/json`, installs, then copies `out/full` and builds (raw turborepo docs `guides/tools/docker.mdx`).
- Remote cache in CI is enabled with `TURBO_TOKEN` / `TURBO_TEAM` env vars (raw turborepo docs `guides/ci-vendors/github-actions.mdx`).

Suggested layout:

```
pakistan-3d-map/
  package.json            # packageManager: pnpm@12.29.0, scripts call turbo
  pnpm-workspace.yaml     # packages: [apps/*, packages/*]; catalog: {...}
  turbo.json
  apps/
    web/                  # React + Vite + CesiumJS
    api/                  # Fastify 5: REST, WebSocket, tile proxy, auth
    worker/               # BullMQ workers (ingest, sync, tile jobs)
  packages/
    schemas/              # Zod schemas shared by web + api + worker
    db/                   # Drizzle schema, migrations (incl. custom PostGIS SQL), client
    queue/                # queue names, job payload types, connection factory
    config/               # tsconfig, lint config
  infra/
    compose.yaml
    martin/config.yaml
    osm2pgsql/pakistan.lua
    planetiler/
  docs/research/
```

Sources: https://pnpm.io/continuous-integration , https://pnpm.io/catalogs , https://turborepo.com/docs/guides/tools/docker

---

## 12. Docker Compose

- Docker Compose latest tag **v5.8.1** (git `docker/compose`; date not captured).
- Startup order (raw `docker/docs` `compose/how-tos/startup-order.md`): `depends_on.<svc>.condition` is one of `service_started`, `service_healthy`, `service_completed_successfully`; `restart: true` on the dependency entry restarts the dependent when the dependency is restarted by Compose. Official Postgres healthcheck example: `test: ["CMD-SHELL", "pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}"]` with `interval: 10s`, `retries: 5`, `start_period: 30s`.
- Profiles (raw `compose/how-tos/profiles.md`): services with `profiles: [...]` start only with `--profile <name>` or `COMPOSE_PROFILES`; services without a profile always start.

Practices to apply:

1. Core services without a profile: `db` (`postgis/postgis:18-3.7`), `valkey`, `martin`, `api`, `worker`, `web`.
2. Profiles: `import` (one-shot `osm2pgsql`, `planetiler`, `tippecanoe` jobs), `observability` (GlitchTip), `tools` (bull-board, pgAdmin). One-shot jobs gate dependents with `service_completed_successfully` (e.g. a `migrate` service before `api`).
3. Healthchecks: db `pg_isready`; valkey `valkey-cli ping` (binary name in the image **UNVERIFIED**); martin has a built-in `HEALTHCHECK` (`martin health`) and has no shell, so do not write a `CMD-SHELL` check for it; api `GET /healthz`.
4. Pin image tags (never `latest`), named volumes for `pgdata` (mind the PG 18 `PGDATA` change), Valkey with `--appendonly yes` and `--maxmemory-policy noeviction` for the queue instance.
5. Martin runs as uid 65532: bind-mounted PMTiles/sprites/fonts must be world-readable or owned by 65532.
6. Secrets via `env_file` / Compose `secrets`, not baked into images; only the reverse proxy publishes ports.

Sources: https://docs.docker.com/compose/how-tos/startup-order/ , https://docs.docker.com/compose/how-tos/profiles/

---

## 13. GitHub Actions CI (pnpm + Playwright + service containers)

Action versions (git tags): `actions/checkout` **v7.0.1**, `actions/setup-node` **v7.2.0**, `actions/cache` **v6.1.0**, `actions/upload-artifact` **v7.0.2**, `pnpm/action-setup` **v6.1.1**. There is also a newer `pnpm/setup` action (its README uses `pnpm/setup@v3`): installs pnpm v11+ as a standalone binary, can install the runtime (`runtime: node@24`), caches (`cache: true`) and runs `pnpm install` by default, replacing `actions/setup-node`. The `pnpm/action-setup` README says it "supports pnpm v12 and earlier" and remains usable with `actions/setup-node`.

Playwright: `@playwright/test` **1.66.0** (2026-12-15), Apache-2.0, node >=20. Docs (raw `microsoft/playwright/main/docs/src/ci.md`): either `npx playwright install --with-deps` on the runner, or run the job in `container: image: mcr.microsoft.com/playwright:v<version>-noble` (so `v1.66.0-noble`; the image version must match the npm version). Docs recommend `workers: 1` in CI for stability and sharding across jobs for scale; upload `playwright-report/` as an artifact.

Shape of the workflow (config, not app code):

```yaml
jobs:
  test:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgis/postgis:18-3.7
        env: { POSTGRES_PASSWORD: postgres, POSTGRES_DB: app }
        ports: ["5432:5432"]
        options: >-
          --health-cmd "pg_isready -U postgres" --health-interval 10s
          --health-timeout 5s --health-retries 5
      valkey:
        image: valkey/valkey:9.2        # exact tag UNVERIFIED
        ports: ["6379:6379"]
    steps:
      - uses: actions/checkout@v7
      - uses: pnpm/setup@v3             # or pnpm/action-setup@v6 + actions/setup-node@v7
        with: { runtime: node@24, cache: true }
      - run: pnpm turbo run lint typecheck test build
      - run: pnpm --filter web exec playwright install --with-deps chromium
      - run: pnpm --filter web exec playwright test
      - uses: actions/upload-artifact@v7
        if: ${{ !cancelled() }}
        with: { name: playwright-report, path: apps/web/playwright-report/ }
```

Gotchas: service containers cannot take a custom command, so Martin (which needs a config/connection argument) is better started with `docker compose up -d --wait` inside the job. CesiumJS needs WebGL: headless Chromium in CI uses software rendering, so 3D E2E tests are slow; the exact Chromium flags needed are **UNVERIFIED** (frontend research area). Input names of `pnpm/setup@v3` beyond `version`, `runtime`, `cache`, `install` were not all read.

Sources: https://playwright.dev/docs/ci , https://github.com/pnpm/setup , https://github.com/pnpm/action-setup

---

## 14. Observability and HTTP hardening

### Sentry SDK and GlitchTip

| Item | Value | Source |
|---|---|---|
| `@sentry/node` / `@sentry/react` / `@sentry/nestjs` / `@sentry/profiling-node` | **11.27.0** (2026-12-14); v11.0.0 released 2026-09-23 (v10.0.0 2025-07-31); MIT | npm |
| Fastify | `fastifyIntegration()`; errors with 3xx/4xx status are skipped by default, override with `shouldHandleError` | raw `getsentry/sentry-docs` fastify guide |
| Init / handler API names for v11 (`Sentry.init`, `setupFastifyErrorHandler`, `--import instrument.mjs`) | **UNVERIFIED** for v11 (setup include not read; v10 -> v11 MIGRATION.md not reviewed) | - |

Sentry SaaS pricing (raw `getsentry/sentry-docs/master/docs/pricing/index.mdx`, i.e. docs.sentry.io/pricing):

- Every **paid** plan includes per month: 50k errors, 5M spans, 5 GB logs, 5 GB application metrics, 50 replays, 1 uptime monitor, 1 cron monitor, 1 GB attachments, $5 Seer credit. Data beyond reserved volume + pay-as-you-go budget is dropped, not billed.
- Extra errors, Team plan: $0.00029/error reserved or $0.0003625 PAYG in the 50k-100k band, falling to $0.000175 / $0.0002188 for 100k-500k. Business: $0.00089 / $0.0011125 then $0.0005 / $0.000625.
- Extra spans: Team $0.0000016 reserved / $0.0000020 PAYG per span (5M-100M); Business $0.0000032 / $0.0000040.
- Logs and metrics beyond 5 GB: $0.50/GB (PAYG only).
- Plan base prices: **Team $26/month, Business $80/month (annual billing), Developer free with 5k errors/month and 1 user**: from secondary sources only (search); sentry.io/pricing unreachable, so **UNVERIFIED**.

GlitchTip (self-hosted, Sentry-SDK compatible): latest release found is **6.2** (blog post 2026-06-22; 6.0 on 2026-02-03, 6.1 on 2026-03-23); MIT; for-profit users are asked to buy a support licence; Docker Compose install with web + worker + PostgreSQL, Valkey/Redis optional, an all-in-one minimal mode exists. All from search snippets: exact current tag, image name (`glitchtip/glitchtip`), PostgreSQL floor, and which SDK v11 features (tracing, logs, replays) it ingests are **UNVERIFIED**. Sentry's own self-hosted stack is far heavier (Kafka, ClickHouse) and is not recommended for this project.

Recommendation: code against `@sentry/node` 11 with the DSN in config so the backend can be Sentry SaaS (Developer or Team) or GlitchTip without code changes; start with errors only and low trace sampling.

### Logging

`pino@10.4.0` (2026-10-02; 10.0.0 on 2025-10-03), `pino-http@11.0.0` (2026-08-15), `pino-pretty@13.2.0` (dev only), all MIT (npm). Fastify embeds pino (`Fastify({ logger: {...} })`, `request.log`), so `pino-http` is not needed in the API. Log JSON to stdout, add `redact` paths for `authorization`/`cookie`, propagate a request id into BullMQ job data, and keep the **audit log in PostgreSQL** (append-only table: actor, role, action, resource, before/after, ip, request id, timestamp) rather than in application logs.

### Helmet, rate limiting, CORS

| Package | Latest | Note | Source |
|---|---|---|---|
| `@fastify/helmet` | 13.2.1 (2026-12-04) | wraps helmet | npm |
| `helmet` | **9.0.0** (2026-12-09), node >=22 | major released 6 days ago | npm |
| `@fastify/rate-limit` | 11.3.0 (2026-11-20) | Redis/Valkey store via an ioredis client for multi-instance limits | npm |
| `@fastify/cors` | 11.4.3 (2026-11-13) | | npm |
| `rate-limiter-flexible` | 11.7.1, ISC | for WebSocket message limits | npm |
| `express-rate-limit` 8.7.6, `cors` 2.8.6 | Express-only, not needed | | npm |

Notes: CesiumJS uses web workers, WASM and inline styles, so the CSP must be written deliberately (`worker-src blob:`, `script-src 'wasm-unsafe-eval'`, `img-src`/`connect-src` for tile hosts); the exact directive list is **UNVERIFIED** here (frontend research). CORS must use an explicit origin allow-list with `credentials: true` for cookie sessions. Rate-limit auth routes and the tile proxy separately; exempt or raise limits for tile bursts. Set `trustProxy` in Fastify when behind a reverse proxy so limits key on the real client IP.

---

## 15. WebSocket library and horizontal scaling

| Library | Latest | Licence | Notes | Source |
|---|---|---|---|---|
| `ws` | **8.23.2** (2026-12-09) | MIT | Plain RFC 6455; used by `@fastify/websocket` and `@nestjs/platform-ws` | npm |
| `socket.io` | 4.8.4 (2026-09-25) | MIT | Rooms, acks, auto-reconnect, long-polling fallback; needs the Socket.IO client and its protocol | npm |
| `@socket.io/redis-adapter` | 8.3.0 (last publish **2024-03-13**) | MIT | Pub/Sub adapter; docs recommend `createShardedAdapter()` (Redis 7.0 sharded pub/sub) for new work; docs warn messages on the Redis channels are not signed or authenticated | npm; raw socket.io-website docs |
| `@socket.io/redis-streams-adapter` | 0.3.1 (2026-03-12) | MIT | Uses a Redis stream; survives temporary Redis disconnects without losing packets | npm; raw docs |
| uWebSockets.js | **v20.72.0** | Apache-2.0 | **Not on npm** (`npm view` 404); install with `npm install uNetworking/uWebSockets.js#v20.72.0`. Native addon that is its own HTTP server, so it cannot share Fastify's server, hooks or plugins | git; raw README |

Recommendation: **`ws` via `@fastify/websocket`**. Our traffic is server -> client push of small JSON/binary deltas (vehicle/aircraft positions, alerts, layer invalidations) to authenticated browsers; we do not need Socket.IO's fallbacks, and staying on Fastify means the session cookie and RBAC hook run on the upgrade request. uWebSockets.js is only worth its operational cost (GitHub-only install, separate server, separate auth path) beyond tens of thousands of concurrent sockets per node.

Scaling pattern with Valkey pub/sub:

1. Each API instance keeps an in-memory map `topic -> Set<socket>`; topics are things like `layer:flights`, `tile:{z}/{x}/{y}` buckets or `region:{id}`.
2. Workers publish events with `PUBLISH topic payload`; every API instance holds one dedicated subscriber connection (a connection in subscribe mode cannot run other commands) and forwards to its local sockets. Pub/Sub is at-most-once: for data that must not be missed, publish from a Valkey Stream (`XADD` / `XREAD` with last-seen id) or let clients re-fetch a snapshot on reconnect.
3. No sticky sessions are needed for raw WebSockets (unlike Socket.IO long-polling). The load balancer must allow upgrades and long idle timeouts; send ping/pong heartbeats and drop dead sockets.
4. Apply backpressure: check `socket.bufferedAmount` and drop or coalesce position updates for slow clients; set `maxPayload` (the `@fastify/websocket` README shows `options: { maxPayload: 1048576 }`).
5. Authorise per subscription (role check when a client subscribes to a topic), not only at connect.
6. Keep pub/sub on the cache Valkey instance, not the BullMQ one.

Sources: https://github.com/websockets/ws , https://github.com/fastify/fastify-websocket , https://socket.io/docs/v4/redis-adapter/ , https://socket.io/docs/v4/redis-streams-adapter/ , https://github.com/uNetworking/uWebSockets.js

---

## 16. Blockers, risks and UNVERIFIED list

### Risks / decisions needed

1. **Very fresh majors**: Martin 2.0 (2026-12-02) / 2.1.0 (2026-12-07), helmet 9.0.0 (2026-12-09), PostgreSQL 19 (2026-11), NestJS 12 (2026-08-27), TypeScript 7.0. Pin exact versions; stay on PostgreSQL 18.
2. **Martin 2.x container**: no shell, uid 65532, x86-64-v3 CPU required (else `-legacycpu`), env vars such as `DATABASE_URL` no longer read implicitly.
3. **Redis licence**: Redis 8 is RSALv2/SSPLv1/AGPLv3. Use Valkey 9.2 (BSD-3) unless there is a reason not to.
4. **Prisma dist-tag trap**: `prisma@latest` is 8.0.0-rc.43. Not recommended anyway.
5. **Drizzle geometry** is typed for points only; other geometry types need a custom type. Drizzle 1.0 is still RC.
6. **OpenMapTiles attribution** is mandatory if we use that schema (default Planetiler profile); Protomaps schema is the no-schema-attribution alternative. OSM attribution is mandatory either way.
7. **TypeBox rename** (`typebox` 1.x vs `@sinclair/typebox` 0.34) and **BullMQ 6** dropping ioredis as a hard dependency and removing repeatable jobs: older tutorials are wrong on both.
8. **Lucia is deprecated**; do not start on it.
9. **Network allow-list**: vendor hosts were unreachable from this session, which is why the items below are unverified.

### UNVERIFIED

- Sentry plan base prices (Team $26/mo, Business $80/mo, Developer free 5k errors / 1 user): secondary sources only. Per-unit overage prices and included quotas are verified from the docs repo.
- GlitchTip: exact latest version (6.2 found, June 2026), image name/tag, PostgreSQL/Valkey requirements, supported SDK v11 features.
- `@sentry/node` v11 init / Fastify error-handler function names and v10 -> v11 breaking changes.
- Docker Hub tag strings for `valkey/valkey` and `redis`; `valkey-cli` availability in the image for healthchecks.
- pmtiles CLI subcommands/flags (docs.protomaps.com unreachable); go-pmtiles, tippecanoe and Planetiler licence texts; Protomaps basemaps current version.
- tippecanoe: 2.82.0 appears in the CHANGELOG on `main` but the newest tag found is 2.79.0 (2025-07-24).
- Planetiler: whether the Java 25+ floor applies to v0.11.2 or only to `main`; whether `--area=pakistan` is a valid area name.
- Geofabrik Pakistan extract: URL (pattern via search), file size, update cadence.
- PostgreSQL 19 announcement date (2026-11-19, via search; tag date 2026-11-16 is verified). PostgreSQL / PostGIS licence texts not re-read.
- better-auth default password hashing algorithm and the argon2 override hook.
- `fastify-type-provider-zod` v7 export names; all inputs of `pnpm/setup@v3`.
- TypeScript 7.0 compatibility of drizzle-kit, tsx, tsup, typescript-eslint, Vite plugins.
- imposm3 PostgreSQL/PostGIS version requirements; Docker Compose v5.8.1 release date.
- CSP directives required by CesiumJS and headless-Chromium WebGL flags for CI (belongs to the frontend research).
