import { expect, test, type Page } from '@playwright/test';
import { createAccount, newAccount } from './support/app';
import { ADMIN, ADMIN_STATE } from './support/env';

/**
 * Open the details of recent entries with this action until one mentions
 * `needle`. Other tests write to the audit log at the same time, so the entry
 * we want is near the top but not necessarily first.
 */
async function openEntryMentioning(page: Page, action: string, needle: string) {
  const buttons = page.getByRole('button', { name: `View details of ${action}` });
  await expect(buttons.first()).toBeVisible();
  const candidates = Math.min(await buttons.count(), 10);
  for (let index = 0; index < candidates; index += 1) {
    await buttons.nth(index).click();
    const dialog = page.getByRole('dialog', { name: 'Audit entry' });
    await expect(dialog).toBeVisible();
    if ((await dialog.innerText()).includes(needle)) return dialog;
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
  throw new Error(`No "${action}" entry mentioning ${needle} among the newest ${candidates}`);
}

test.describe('audit log', () => {
  test.use({ storageState: ADMIN_STATE });

  test('records sign-ins and account changes, with who did them', async ({ page }, testInfo) => {
    const account = newAccount('viewer', `${testInfo.project.name}-audit`);
    await page.goto('/admin/users');
    await createAccount(page, account);

    await page.goto('/admin/audit');
    await expect(page.getByRole('heading', { name: 'Audit log', level: 1 })).toBeVisible();

    const table = page.getByRole('table');
    await expect(table).toBeVisible();

    // The administrator's own sign-in (made by the setup step) is on record.
    await expect(
      table.getByRole('row').filter({ hasText: 'auth.login' }).filter({ hasText: ADMIN.email }),
    ).not.toHaveCount(0);

    // So is the account just created, attributed to the administrator.
    await expect(
      table.getByRole('row').filter({ hasText: 'user.create' }).filter({ hasText: ADMIN.email }),
    ).not.toHaveCount(0);
    const entry = await openEntryMentioning(page, 'user.create', account.email);
    await expect(entry).toContainText(account.email);
    await expect(entry).toContainText('viewer');
    // Secrets never reach the log.
    await expect(entry).not.toContainText(account.password);
  });
});
