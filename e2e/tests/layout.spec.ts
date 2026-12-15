import { expect, test } from '@playwright/test';
import { horizontalOverflow, startInLanguage } from './support/app';
import { ADMIN_STATE } from './support/env';
import { text } from './support/translations';

/**
 * Nothing may stick out sideways: a page that scrolls horizontally on a phone
 * is broken. Runs in every project; the "phone" project is the one that
 * matters most. Wide tables are allowed to scroll inside their own frame,
 * which does not widen the page.
 */
const SIGNED_IN_PAGES = [
  '/',
  '/admin/users',
  '/admin/audit',
  '/settings/keys',
  '/no-such-page',
] as const;

for (const language of ['en', 'ur'] as const) {
  test.describe(`layout in ${language}`, () => {
    test('the login page has no horizontal overflow', async ({ page }) => {
      await startInLanguage(page, language);
      await page.goto('/login');
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await horizontalOverflow(page)).toBe(0);
    });

    test.describe('signed in', () => {
      test.use({ storageState: ADMIN_STATE });

      for (const path of SIGNED_IN_PAGES) {
        test(`${path} has no horizontal overflow`, async ({ page }) => {
          await startInLanguage(page, language);
          await page.goto(path);
          await expect(page.locator('html')).toHaveAttribute('lang', language);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          // Data-driven pages: wait until the loading skeleton is gone.
          await expect(
            page.getByRole('status', { name: text(language, 'common.loading') }),
          ).toHaveCount(0);
          await page.evaluate(() => document.fonts.ready);
          expect(await horizontalOverflow(page)).toBe(0);
        });
      }
    });
  });
}
