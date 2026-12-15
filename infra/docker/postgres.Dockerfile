# syntax=docker/dockerfile:1
#
# Database image: PostgreSQL 18 + PostGIS 3.7 (Debian trixie), from Docker Hub.
#
#   docker build -f infra/docker/postgres.Dockerfile -t pk3d-postgres infra/docker
#
# Phase 0 adds nothing to the upstream image except a health check. The file
# exists so that every environment (dev, CI, production) starts the database
# from one place, and so later phases have one place to extend it.
#
# PHASE 3 (generated buildings): roofs are produced in SQL with PostGIS
# CG_GenerateRoof, which needs the postgis_sfcgal extension linked against
# SFCGAL >= 2.3 (docs/research/09-verification.md, row 36). The upstream README
# read on 2026-12-15 lists SFCGAL 2.0 for this tag, while the image actually
# pulled that day reports libsfcgal2 2.3.0-1.pgdg13+1 (dpkg -l). Until Phase 3
# has run CG_GenerateRoof against this image, treat that as unproven. If it
# falls short, THIS is where the newer SFCGAL goes: a build stage here that
# compiles SFCGAL >= 2.3 (CGAL, Boost, GMP, MPFR) and PostGIS against it, with
# the result copied over the stock libraries. `CREATE EXTENSION postgis_sfcgal`
# itself belongs in a migration in packages/db, next to the PostGIS one.
#
# The PostGIS image README recommends 18-3.7 over 19-3.7 for production for now.
# Volumes: PostgreSQL 18 images keep data in /var/lib/postgresql/18/docker, so
# mount the volume at /var/lib/postgresql (not the pre-18 .../data path).

ARG POSTGIS_IMAGE=postgis/postgis:18-3.7
FROM ${POSTGIS_IMAGE}

# Ready means: accepting connections for the configured database, over TCP
# (the server restarts once during first-time initialisation; the socket-only
# bootstrap instance must not count as ready).
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=6 \
  CMD pg_isready --host 127.0.0.1 --username "${POSTGRES_USER:-postgres}" --dbname "${POSTGRES_DB:-${POSTGRES_USER:-postgres}}" || exit 1
