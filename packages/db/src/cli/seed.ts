/**
 * Create the first administrator:  pnpm db:seed
 * Reads DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD and ADMIN_NAME from the
 * environment. Idempotent; run `pnpm db:migrate` first. Exits non-zero on failure.
 */
import { EnvValidationError, parseEnv, seedEnvSchema } from '@pk3d/shared/env';
import { createDatabase } from '../client';
import { seedAdmin } from '../seed';

async function main(): Promise<void> {
  const env = parseEnv(seedEnvSchema, process.env);
  const handle = createDatabase({ url: env.DATABASE_URL, max: 1, applicationName: 'pk3d-seed' });
  try {
    const result = await seedAdmin(handle.db, {
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      name: env.ADMIN_NAME,
    });
    if (result.status === 'created') {
      console.log(`Created admin ${env.ADMIN_EMAIL} (id ${result.userId}).`);
    } else if (result.role === 'admin') {
      console.log(`Admin ${env.ADMIN_EMAIL} already exists; nothing changed.`);
    } else {
      console.warn(
        `An account for ${env.ADMIN_EMAIL} already exists with role "${result.role}". ` +
          'It was NOT changed. Promote it from an admin account, or seed a different email.',
      );
    }
  } finally {
    await handle.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exitCode = 1;
});
