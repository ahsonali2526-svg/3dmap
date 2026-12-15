import { hash, verify } from '@node-rs/argon2';

/**
 * Password hashing for the whole system: argon2id.
 *
 * better-auth's built-in default is scrypt; apps/api passes these two functions
 * to `emailAndPassword.password.{hash,verify}` so that sign-up, sign-in,
 * password change and the seed (src/seed.ts) all produce and accept the same
 * format. The parameters are encoded in each hash, so they can be raised later
 * without invalidating stored hashes.
 */
export const ARGON2_OPTIONS = {
  // @node-rs/argon2 defaults to the argon2id variant; password.test.ts asserts it.
  /** KiB. 64 MiB, above the OWASP minimum of 19 MiB. */
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
  outputLen: 32,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

/** Resolves `false` (never throws) for a wrong password or a malformed hash. */
export async function verifyPassword(input: { hash: string; password: string }): Promise<boolean> {
  try {
    return await verify(input.hash, input.password);
  } catch {
    return false;
  }
}
