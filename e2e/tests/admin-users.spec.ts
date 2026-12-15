import { expect, test } from '@playwright/test';
import { accountMenu, closeMenu, navigationLinkNames, newAccount, signIn } from './support/app';
import { ADMIN, ADMIN_STATE } from './support/env';

test.describe('user administration', () => {
  test.use({ storageState: ADMIN_STATE });

  test('the administrator creates an editor, who can then sign in', async ({
    page,
    browser,
  }, testInfo) => {
    const editor = newAccount('editor', testInfo.project.name);

    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'Users', level: 1 })).toBeVisible();

    await page.getByRole('button', { name: 'Add user' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a user' });
    await dialog.getByLabel('Full name').fill(editor.name);
    await dialog.getByLabel('Email address').fill(editor.email);
    await dialog.getByLabel('Initial password').fill(editor.password);
    await dialog.getByLabel('Role').selectOption('editor');
    await dialog.getByRole('button', { name: 'Create account' }).click();

    await expect(dialog).toBeHidden();
    await expect(
      page.getByText(`Account created for ${editor.email}`, { exact: true }),
    ).toBeVisible();

    // The new account is listed, as an editor, and active.
    const row = page.getByRole('row').filter({ hasText: editor.email });
    await expect(row).toBeVisible();
    await expect(row.getByLabel(`Role for ${editor.name}`)).toHaveValue('editor');
    await expect(row).toContainText('Active');

    // And it works: the editor signs in from a separate browser session.
    const editorContext = await browser.newContext({
      ...testInfo.project.use,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const editorPage = await editorContext.newPage();
      await signIn(editorPage, editor);
      await accountMenu(editorPage).click();
      const accountDetails = editorPage.getByRole('menu');
      await expect(accountDetails).toContainText('Editor');
      await closeMenu(editorPage);

      // Editors are not administrators either.
      const links = await navigationLinkNames(editorPage);
      expect(links).not.toContain('Users');
      expect(links).not.toContain('Audit log');
    } finally {
      await editorContext.close();
    }
  });

  test('a duplicate email address is rejected in the form', async ({ page }, testInfo) => {
    const account = newAccount('viewer', `${testInfo.project.name}-dup`);
    await page.goto('/admin/users');

    for (const attempt of [1, 2]) {
      await page.getByRole('button', { name: 'Add user' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add a user' });
      await dialog.getByLabel('Full name').fill(account.name);
      await dialog.getByLabel('Email address').fill(account.email);
      await dialog.getByLabel('Initial password').fill(account.password);
      await dialog.getByRole('button', { name: 'Create account' }).click();
      if (attempt === 1) {
        await expect(dialog).toBeHidden();
      } else {
        await expect(
          dialog.getByText('An account with this email address already exists.'),
        ).toBeVisible();
      }
    }
  });

  test('the list says how many accounts there are and can be searched', async ({ page }) => {
    await page.goto('/admin/users');
    const table = page.getByRole('table');
    await expect(table).toBeVisible();
    // "Showing 1–N of M accounts": the total is always on screen.
    await expect(page.getByText(/^Showing 1–\d+ of \d+ accounts$/)).toBeVisible();

    const search = page.getByRole('searchbox', {
      name: 'Search accounts by name or email address',
    });
    await search.fill(ADMIN.email);
    await expect(page.getByText('Showing 1–1 of 1 accounts', { exact: true })).toBeVisible();
    await expect(table.getByRole('row').filter({ hasText: ADMIN.email })).toBeVisible();
    await expect(table.getByRole('row')).toHaveCount(2); // header + the one match

    await search.fill('no-such-account-anywhere');
    await expect(page.getByText('No account matches “no-such-account-anywhere”.')).toBeVisible();

    await search.fill('');
    await expect(table.getByRole('row').nth(1)).toBeVisible();
  });
});
