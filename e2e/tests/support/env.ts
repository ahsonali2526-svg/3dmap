import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/**
 * Where the tests find the app and the seeded administrator.
 *
 * Defaults come from `e2e/stack.env`, the environment of the throwaway stack
 * started by `pnpm --filter @pk3d/e2e stack:up`. To test another deployment
 * (for example `pnpm dev`), set E2E_BASE_URL, E2E_ADMIN_EMAIL and
 * E2E_ADMIN_PASSWORD; those always win.
 */
const STACK_ENV_FILE = fileURLToPath(new URL('../../stack.env', import.meta.url));

const stackEnv = existsSync(STACK_ENV_FILE) ? parseEnv(readFileSync(STACK_ENV_FILE, 'utf8')) : {};

function setting(override: string, stackKey: string): string {
  const value = process.env[override]?.trim() ?? '';
  if (value !== '') return value;
  const fallback = stackEnv[stackKey]?.trim() ?? '';
  if (fallback !== '') return fallback;
  throw new Error(
    `End-to-end tests need ${override} (or ${stackKey} in e2e/stack.env). See e2e/README.md.`,
  );
}

export const BASE_URL = setting('E2E_BASE_URL', 'PUBLIC_URL').replace(/\/$/, '');

export const ADMIN = {
  email: setting('E2E_ADMIN_EMAIL', 'ADMIN_EMAIL'),
  password: setting('E2E_ADMIN_PASSWORD', 'ADMIN_PASSWORD'),
} as const;

/**
 * Saved sign-in state, written by `auth.setup.ts` and reused by the other
 * tests. It lives in Playwright's output folder, which is git-ignored and
 * emptied at the start of every run.
 */
export const AUTH_DIR = fileURLToPath(new URL('../../test-results/.auth', import.meta.url));
export const ADMIN_STATE = `${AUTH_DIR}/admin.json`;
export const VIEWER_STATE = `${AUTH_DIR}/viewer.json`;
export const VIEWER_ACCOUNT_FILE = `${AUTH_DIR}/viewer-account.json`;
