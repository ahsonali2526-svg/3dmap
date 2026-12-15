import { mkdirSync, writeFileSync } from 'node:fs';
import { test as setup } from '@playwright/test';
import { createAccount, newAccount, signIn } from './support/app';
import { ADMIN, ADMIN_STATE, AUTH_DIR, VIEWER_ACCOUNT_FILE, VIEWER_STATE } from './support/env';

/**
 * Runs once before the browser projects. Signs in as the seeded administrator,
 * has the administrator create a viewer, signs in as that viewer, and saves
 * both sessions so the other tests do not each pay for a sign-in.
 */
setup('sign in as administrator and create a viewer', async ({ page, browser }) => {
  mkdirSync(AUTH_DIR, { recursive: true });

  await signIn(page, ADMIN);
  await page.context().storageState({ path: ADMIN_STATE });

  const viewer = newAccount('viewer', 'shared');
  await createAccount(page, viewer);
  writeFileSync(VIEWER_ACCOUNT_FILE, JSON.stringify(viewer, null, 2));

  const viewerContext = await browser.newContext();
  try {
    const viewerPage = await viewerContext.newPage();
    await signIn(viewerPage, viewer);
    await viewerContext.storageState({ path: VIEWER_STATE });
  } finally {
    await viewerContext.close();
  }
});
