import { expect, test } from '@playwright/test';
import { api } from './support/app';
import { ADMIN_STATE } from './support/env';

interface ProviderStatus {
  id: string;
  enabled: boolean;
}

function isProviderStatusList(value: unknown): value is ProviderStatus[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) =>
        typeof item === 'object' &&
        item !== null &&
        'id' in item &&
        typeof item.id === 'string' &&
        'enabled' in item &&
        typeof item.enabled === 'boolean',
    )
  );
}

test.describe('provider keys', () => {
  test.use({ storageState: ADMIN_STATE });

  test('services without a key say "Add a key to enable"', async ({ page }) => {
    await page.goto('/settings/keys');
    await expect(page.getByRole('heading', { name: 'Provider keys', level: 1 })).toBeVisible();
    await expect(page.getByText('This page is read-only')).toBeVisible();

    const list = page.getByRole('list', { name: 'Provider services' });
    await expect(list).toBeVisible();

    // What the server says is switched off...
    const response = await api(page, 'GET', '/api/providers/status');
    expect(response.status).toBe(200);
    const body = response.body;
    const features =
      typeof body === 'object' && body !== null && 'providers' in body ? body.providers : null;
    if (!isProviderStatusList(features)) {
      throw new Error(`Unexpected /api/providers/status body: ${JSON.stringify(body)}`);
    }
    const disabled = features.filter((feature) => !feature.enabled);
    // The test stack is started without any provider key (e2e/stack.env).
    expect(disabled.length, 'the test stack must run without provider keys').toBeGreaterThan(0);

    // ...is exactly what the page marks, one card per service.
    const cards = list.locator('> li');
    await expect(cards).toHaveCount(features.length);
    await expect(list.getByText('Add a key to enable')).toHaveCount(disabled.length);

    // A known keyless service, by name.
    const google = cards.filter({ hasText: 'Google Map Tiles' });
    await expect(google).toContainText('Add a key to enable');
    await expect(google).toContainText('GOOGLE_MAPS_API_KEY');
  });
});
