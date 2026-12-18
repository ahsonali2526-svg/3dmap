/**
 * Apply pending migrations:  pnpm db:migrate
 *
 * Reads from the environment (the repo-root .env is loaded by the package
 * script when present):
 *   DATABASE_MIGRATION_URL  the role that owns the schema; runs the migrations
 *   DATABASE_URL            what the apps connect with (role "pk3d_app")
 * After migrating it sets the password of pk3d_app to the one in DATABASE_URL,
 * so the apps can sign in with exactly the URL they are given. Running it
 * again after changing that password rotates it.
 *
 * With GEODATA_DIR set it then loads the gazetteer and boundary files found
 * there (src/geodata.ts); a dataset whose files did not change is skipped.
 *
 * With no DATABASE_MIGRATION_URL the migrations run as DATABASE_URL and the
 * application role is left alone (single-role development set-ups only).
 * Exits non-zero on failure.
 */
import { migrateEnvSchema, parseEnv } from '@pk3d/shared/env';
import { APP_DATABASE_ROLE, provisionAppRole } from '../app-role';
import { loadGeodata } from '../geodata';
import { runMigrations } from '../migrate';

async function main(): Promise<void> {
  const env = parseEnv(migrateEnvSchema, process.env);
  const ownerUrl = env.DATABASE_MIGRATION_URL ?? env.DATABASE_URL;

  const app = new URL(env.DATABASE_URL);
  const appUser = decodeURIComponent(app.username);
  const appPassword = decodeURIComponent(app.password);
  if (env.DATABASE_MIGRATION_URL !== undefined) {
    if (appUser !== APP_DATABASE_ROLE) {
      throw new Error(
        `DATABASE_URL must connect as the application role "${APP_DATABASE_ROLE}" when ` +
          'DATABASE_MIGRATION_URL is set (see .env.example).',
      );
    }
    if (appPassword === '') {
      throw new Error(`DATABASE_URL must carry the password for role "${APP_DATABASE_ROLE}".`);
    }
  }

  const result = await runMigrations({ url: ownerUrl });
  console.log(
    result.applied === 0
      ? `Database is up to date (${result.total} migrations).`
      : `Applied ${result.applied} migration(s); ${result.total} in total.`,
  );

  if (env.GEODATA_DIR !== undefined) {
    for (const result of await loadGeodata({ url: ownerUrl, dir: env.GEODATA_DIR })) {
      console.log(
        result.status === 'absent'
          ? `Geodata: no ${result.dataset} files in ${env.GEODATA_DIR}.`
          : `Geodata: ${result.dataset} ${result.status} (${result.records} records).`,
      );
    }
  }

  if (env.DATABASE_MIGRATION_URL === undefined) {
    console.warn(
      `DATABASE_MIGRATION_URL is not set: migrated as the DATABASE_URL role, and the application ` +
        `role "${APP_DATABASE_ROLE}" was not given a password. Fine for a throwaway database; ` +
        'the apps refuse to run as a superuser or schema owner in production.',
    );
    return;
  }
  await provisionAppRole({ ownerUrl, password: appPassword });
  console.log(`Role "${APP_DATABASE_ROLE}" can sign in with the password from DATABASE_URL.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
