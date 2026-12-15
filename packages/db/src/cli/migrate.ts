/**
 * Apply pending migrations:  pnpm db:migrate
 * Reads DATABASE_URL from the environment (the repo-root .env is loaded by the
 * package script when present). Exits non-zero on failure.
 */
import { EnvValidationError, migrateEnvSchema, parseEnv } from '@pk3d/shared/env';
import { runMigrations } from '../migrate';

async function main(): Promise<void> {
  const env = parseEnv(migrateEnvSchema, process.env);
  const result = await runMigrations({ url: env.DATABASE_URL });
  console.log(
    result.applied === 0
      ? `Database is up to date (${result.total} migrations).`
      : `Applied ${result.applied} migration(s); ${result.total} in total.`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exitCode = 1;
});
