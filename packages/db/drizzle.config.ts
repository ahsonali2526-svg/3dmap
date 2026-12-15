import { defineConfig } from 'drizzle-kit';

/**
 * Used by `drizzle-kit generate` (schema -> SQL migration, no database needed).
 * Applying migrations is done by src/cli/migrate.ts, not by drizzle-kit.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  // Leave PostGIS's own tables (spatial_ref_sys, ...) alone.
  extensionsFilters: ['postgis'],
  strict: true,
  verbose: true,
});
