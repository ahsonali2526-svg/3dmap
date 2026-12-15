import { expect, test } from '@playwright/test';

/**
 * Checks the test harness itself (browser launches, renders, runs script)
 * without needing the app. App journeys live in their own spec files.
 */
test.describe('e2e harness', () => {
  test('launches Chromium and renders a page', async ({ page, browserName }) => {
    expect(browserName).toBe('chromium');
    await page.setContent('<main><h1>harness</h1><button>Go</button><output></output></main>');
    await page.evaluate(() => {
      const button = document.querySelector('button');
      const output = document.querySelector('output');
      button?.addEventListener('click', () => {
        if (output !== null) output.textContent = 'clicked';
      });
    });
    await page.getByRole('button', { name: 'Go' }).click();
    await expect(page.locator('output')).toHaveText('clicked');
  });

  test('lays out right-to-left documents', async ({ page }) => {
    await page.setContent(
      '<html lang="ur" dir="rtl"><body style="margin:0"><span id="s">اردو</span></body></html>',
    );
    const box = await page.locator('#s').boundingBox();
    // The layout width, which on a phone profile differs from the viewport
    // when the document has no viewport meta tag.
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    expect(box).not.toBeNull();
    // In an RTL document inline content starts at the right edge.
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(width, 0);
  });
});
