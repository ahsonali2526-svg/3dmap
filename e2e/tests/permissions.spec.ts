import { expect, test } from '@playwright/test';
import { api, navigationLinkNames } from './support/app';
import { VIEWER_STATE } from './support/env';

test.describe('a viewer', () => {
  test.use({ storageState: VIEWER_STATE });

  test('is not offered the admin pages', async ({ page }) => {
    await page.goto('/');
    const links = await navigationLinkNames(page);
    expect(links).toContain('Map');
    expect(links).not.toContain('Users');
    expect(links).not.toContain('Audit log');
  });

  for (const path of ['/admin/users', '/admin/audit']) {
    test(`cannot open ${path} by typing its address`, async ({ page }) => {
      const adminRequests: string[] = [];
      page.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/admin/')) {
          adminRequests.push(request.url());
        }
      });

      await page.goto(path);
      await expect(
        page.getByRole('heading', { name: 'You do not have access to this page' }),
      ).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
      // The page never even asks the server for the data.
      expect(adminRequests).toEqual([]);
    });
  }

  test('is refused by the API itself, not only by the screens', async ({ page }) => {
    await page.goto('/');
    const users = await api(page, 'GET', '/api/admin/users');
    expect(users.status).toBe(403);
    expect(users.body).toMatchObject({ code: 'forbidden' });

    const audit = await api(page, 'GET', '/api/admin/audit');
    expect(audit.status).toBe(403);

    const create = await api(page, 'POST', '/api/admin/users', {
      name: 'Should Not Exist',
      email: 'should-not-exist@e2e.example.org',
      password: 'a-long-enough-password',
      role: 'admin',
    });
    expect(create.status).toBe(403);
  });
});
