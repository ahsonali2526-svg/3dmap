import { expect, test } from '@playwright/test';
import { accountMenu, signIn } from './support/app';
import { ADMIN } from './support/env';

test.describe('signing in', () => {
  test('a signed-out visitor is sent to the login page', async ({ page }) => {
    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fusers$/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('the administrator signs in, sees the app, and signs out', async ({ page }) => {
    await signIn(page, ADMIN);

    await expect(page.getByRole('heading', { name: '3D map arrives in Phase 1' })).toBeVisible();

    await accountMenu(page).click();
    const menu = page.getByRole('menu');
    await expect(menu).toContainText(ADMIN.email);
    await expect(menu).toContainText('Administrator');

    await menu.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    // The session is really gone, not just hidden.
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('a wrong password is refused with a clear message', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email address').fill(ADMIN.email);
    await page.getByLabel('Password', { exact: true }).fill('not-the-password-0000');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('The email address or password is incorrect.')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    await expect(accountMenu(page)).toHaveCount(0);
  });
});
