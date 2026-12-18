import type { Page } from '@playwright/test';
import { api, startInLanguage } from './support/app';
import { ADMIN_STATE } from './support/env';
import { expect, openMap, requireData, settle, test } from './support/map';
import { text } from './support/translations';

/**
 * Phase 2 in a real browser: place search, fly-to and the layers panel,
 * against whatever the stack has loaded (the fixture holds the 440 most
 * important real places; the full data has 173,742). The boundary files are
 * not in the fixture, so the panel must say how to build them.
 */
test.use({ storageState: ADMIN_STATE });
test.describe.configure({ timeout: 240_000 });

interface LayerConfig {
  id: string;
  available: boolean;
  buildCommand?: string;
  dataset: { title: string; status: string; records: number } | null;
}

async function layers(page: Page): Promise<LayerConfig[]> {
  const result = await api(page, 'GET', '/api/map/config');
  expect(result.status).toBe(200);
  return (result.body as { layers?: LayerConfig[] }).layers ?? [];
}

const searchInput = (page: Page) => page.getByTestId('map-search-input');
const centre = (page: Page) => page.getByTestId('map-coordinates');

test('searching for Lahore lists the city and flies there', async ({ page }) => {
  await openMap(page, '#v=69,30,6000000');
  const places = (await layers(page)).find((layer) => layer.id === 'places');
  requireData(places?.available === true, 'this stack has no place data loaded');

  await searchInput(page).fill('Lahore');
  const option = page.getByRole('option').filter({ hasText: 'Lahore' }).first();
  await expect(option).toBeVisible();
  await expect(option).toContainText('لاہور');
  // The data's own credit is under the results.
  await expect(page.getByTestId('map-search-results')).toContainText('OpenStreetMap');

  await option.click();
  // The camera looks at the place from an angle, so it is the centre readout
  // (the point in the middle of the screen) that lands on Lahore.
  await expect(centre(page)).toHaveText(/31\.5\d*° N, 74\.3\d*° E/, { timeout: 60_000 });
  await expect(searchInput(page)).toHaveValue(/Lahore/);
});

test('search answers in Urdu for an Urdu name', async ({ page }) => {
  await startInLanguage(page, 'ur');
  await openMap(page, '#v=69,30,6000000');
  const places = (await layers(page)).find((layer) => layer.id === 'places');
  requireData(places?.available === true, 'this stack has no place data loaded');

  await page.getByRole('combobox', { name: text('ur', 'map.search.label') }).fill('کراچی');
  const option = page.getByRole('option').filter({ hasText: 'کراچی' }).first();
  await expect(option).toBeVisible();
  await expect(option).toContainText('Karachi');
});

test('a typed position is offered without the server', async ({ page }) => {
  await openMap(page, '#v=69,30,6000000');
  await searchInput(page).fill('35.88, 76.51');
  const option = page
    .getByRole('option')
    .filter({ hasText: text('en', 'map.search.goToPosition') });
  await option.click();
  await expect(centre(page)).toHaveText(/35\.88\d*° N, 76\.51\d*° E/, { timeout: 60_000 });
});

test('the layers panel turns place names on, and says how to build missing data', async ({
  page,
}) => {
  const labelRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/places/labels') labelRequests.push(url.search);
  });

  await openMap(page, '#v=71,30,2500000');
  const config = await layers(page);
  const places = config.find((layer) => layer.id === 'places');
  const boundaries = config.find((layer) => layer.id === 'boundaries');
  requireData(places?.available === true, 'this stack has no place data loaded');
  await settle(page);

  await page
    .getByRole('button', { name: text('en', 'map.controls.settings'), exact: true })
    .click();
  const placesRow = page.locator('[data-layer="places"]');
  await expect(placesRow).toContainText(places?.dataset?.title ?? '');
  await placesRow.getByRole('checkbox').check();
  await expect.poll(() => labelRequests.length).toBeGreaterThan(0);
  await expect(page).toHaveURL(/[#&]l=places/);
  // The data's credit joins the map credits while the layer is on.
  await expect(page.getByTestId('map-attribution-line')).toContainText('OpenStreetMap');
  await expect(placesRow.getByRole('slider')).toBeVisible();

  const boundariesRow = page.locator('[data-layer="boundaries"]');
  if (boundaries?.available === true) {
    await expect(boundariesRow).toContainText(boundaries.dataset?.title ?? '');
  } else {
    await expect(boundariesRow.getByRole('checkbox')).toBeDisabled();
    await expect(boundariesRow).toContainText(boundaries?.buildCommand ?? 'build.sh');
  }

  await placesRow.getByRole('checkbox').uncheck();
  await expect(page).not.toHaveURL(/[#&]l=places/);
});
