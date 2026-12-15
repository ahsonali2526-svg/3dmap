import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './support/env';
import { text } from './support/translations';

test.describe('language', () => {
  test('the login page switches to Urdu and lays out right-to-left', async ({ page }) => {
    await page.goto('/login');
    const html = page.locator('html');
    await expect(html).toHaveAttribute('lang', 'en');
    await expect(html).toHaveAttribute('dir', 'ltr');

    await page.getByRole('button', { name: 'Switch language to Urdu' }).click();
    await expect(html).toHaveAttribute('lang', 'ur');
    await expect(html).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { name: text('ur', 'login.title') })).toBeVisible();
  });

  test.describe('signed in', () => {
    test.use({ storageState: ADMIN_STATE });

    test('switching to Urdu makes the page right-to-left, and the choice is kept', async ({
      page,
    }) => {
      await page.goto('/');
      const html = page.locator('html');
      await expect(html).toHaveAttribute('dir', 'ltr');

      // In a left-to-right page the account button sits at the right edge.
      const account = page.getByRole('button', { name: /^Account menu/ });
      const viewport = page.viewportSize();
      if (viewport === null) throw new Error('This test needs a fixed viewport');
      const before = await account.boundingBox();
      expect(before).not.toBeNull();
      expect(before?.x ?? 0).toBeGreaterThan(viewport.width / 2);

      await page.getByRole('button', { name: 'Switch language to Urdu' }).click();
      await expect(html).toHaveAttribute('lang', 'ur');
      await expect(html).toHaveAttribute('dir', 'rtl');
      await expect(page.locator('body')).toHaveCSS('direction', 'rtl');

      // The layout really mirrors: the same button is now at the left edge.
      // (Its accessible name is now in Urdu, so find it by position in the bar.)
      const mirrored = page.locator('header').getByRole('button').last();
      await expect
        .poll(async () => (await mirrored.boundingBox())?.x ?? Number.POSITIVE_INFINITY)
        .toBeLessThan(viewport.width / 2);

      // Reloading keeps Urdu, with no flash of the English layout attributes.
      await page.reload();
      await expect(html).toHaveAttribute('lang', 'ur');
      await expect(html).toHaveAttribute('dir', 'rtl');

      // And back again.
      await page
        .getByRole('button', {
          name: text('ur', 'language.switchTo').replace('{{language}}', text('ur', 'language.en')),
        })
        .click();
      await expect(html).toHaveAttribute('lang', 'en');
      await expect(html).toHaveAttribute('dir', 'ltr');
    });
  });
});
