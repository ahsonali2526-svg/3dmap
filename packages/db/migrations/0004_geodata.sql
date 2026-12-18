-- Geodata for search, labels and boundaries (Phase 2). Hand-written: Drizzle
-- cannot express trigram indexes or generated columns over PostGIS types,
-- and these tables are written only by the loader (src/geodata.ts), never
-- by the application, so they are not in the Drizzle schema. The API reads
-- them with plain SQL (apps/api/src/modules/search).
--
-- Every row carries the dataset it came from. A dataset is replaced as a
-- whole, in one transaction, when its file changes (geodata_loads records
-- which version is loaded), so a boundary set can be swapped for another
-- with one pipeline run and one load.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TABLE geodata_loads (
  dataset text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('places', 'boundaries')),
  version text NOT NULL,
  sha256 text NOT NULL,
  records integer NOT NULL CHECK (records >= 0),
  manifest jsonb NOT NULL,
  loaded_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Named places and features (OpenStreetMap: settlements, peaks, passes,
-- glaciers, lakes, rivers, airports, stations, national parks).
CREATE TABLE places (
  dataset text NOT NULL REFERENCES geodata_loads (dataset) ON DELETE CASCADE,
  id text NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  name_en text,
  name_ur text,
  -- What a query is matched against: every name, lower case.
  search text GENERATED ALWAYS AS (
    lower(name || ' ' || coalesce(name_en, '') || ' ' || coalesce(name_ur, ''))
  ) STORED,
  geom geometry(Point, 4326) NOT NULL,
  -- Extent for features that have one (lakes, rivers, parks); null for points.
  west double precision,
  south double precision,
  east double precision,
  north double precision,
  population integer,
  ele integer,
  rank smallint NOT NULL CHECK (rank BETWEEN 1 AND 9),
  PRIMARY KEY (dataset, id),
  CHECK ((west IS NULL) = (east IS NULL) AND (south IS NULL) = (north IS NULL) AND (west IS NULL) = (south IS NULL))
);
--> statement-breakpoint
CREATE INDEX places_search_trgm ON places USING gin (search gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX places_geom ON places USING gist (geom);
--> statement-breakpoint
CREATE INDEX places_rank ON places (rank);
--> statement-breakpoint
-- Administrative units of a boundary dataset (geoBoundaries until the user
-- names the official one). level: 0 country, 1 province or territory,
-- 2 district, 3 tehsil.
CREATE TABLE admin_units (
  dataset text NOT NULL REFERENCES geodata_loads (dataset) ON DELETE CASCADE,
  level smallint NOT NULL CHECK (level BETWEEN 0 AND 4),
  unit_id text NOT NULL,
  name text NOT NULL,
  search text GENERATED ALWAYS AS (lower(name)) STORED,
  geom geometry(MultiPolygon, 4326) NOT NULL,
  label_point geometry(Point, 4326) NOT NULL,
  west double precision NOT NULL,
  south double precision NOT NULL,
  east double precision NOT NULL,
  north double precision NOT NULL,
  PRIMARY KEY (dataset, level, unit_id)
);
--> statement-breakpoint
CREATE INDEX admin_units_search_trgm ON admin_units USING gin (search gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX admin_units_geom ON admin_units USING gist (geom);
--> statement-breakpoint
-- The application only reads these; the loader runs as the owner.
GRANT SELECT ON geodata_loads, places, admin_units TO pk3d_app;
