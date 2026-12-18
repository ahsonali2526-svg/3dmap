import { randomBytes } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

export type Role = 'admin' | 'editor' | 'viewer';

export interface Account {
  name: string;
  email: string;
  password: string;
  role: Role;
}

/** A new account that cannot collide with one from another test or an earlier run. */
export function newAccount(role: Role, label: string): Account {
  const id = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    name: `E2E ${role} ${id}`,
    email: `e2e-${role}-${slug}-${id}@e2e.example.org`,
    password: `Pw-${randomBytes(12).toString('hex')}`,
    role,
  };
}

/** The account button in the top bar; present only when signed in. */
export function accountMenu(page: Page) {
  return page.getByRole('button', { name: /^Account menu/ });
}

/** Sign in through the login form, the way a person does. */
export async function signIn(
  page: Page,
  credentials: { email: string; password: string },
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(credentials.email);
  await page.getByLabel('Password', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(accountMenu(page)).toBeVisible();
  await expect(page).not.toHaveURL(/\/login/);
}

export interface ApiResult {
  status: number;
  body: unknown;
}

/**
 * Call the API from inside the page, so the request carries the browser's own
 * session cookie and Origin header exactly as the app's requests do.
 * The page must already be on the app's origin.
 */
export async function api(
  page: Page,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
): Promise<ApiResult> {
  return page.evaluate(
    async ([requestMethod, requestPath, payload]) => {
      const response = await fetch(requestPath, {
        method: requestMethod,
        credentials: 'same-origin',
        ...(payload === null
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: payload }),
      });
      const text = await response.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // Not JSON: keep the text.
      }
      return { status: response.status, body: parsed };
    },
    [method, path, body === undefined ? null : JSON.stringify(body)] as const,
  );
}

/** Create an account as the signed-in administrator, without going through the form. */
export async function createAccount(page: Page, account: Account): Promise<void> {
  const result = await api(page, 'POST', '/api/admin/users', {
    name: account.name,
    email: account.email,
    password: account.password,
    role: account.role,
  });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
}

/**
 * Close the open dropdown menu with Escape. While a notification is on screen
 * the first Escape can go to the notification instead of the menu, so the key
 * is repeated until the menu is gone.
 */
export async function closeMenu(page: Page): Promise<void> {
  const menu = page.getByRole('menu');
  // The menu fades out. Behind it the map may be loading, and with WebGL drawn
  // in software that can hold the closing animation for seconds (seen on the
  // real-data stack: the menu was already "closed" but still on screen after
  // 1 s), so each try waits longer than the animation can.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

/**
 * Names of the destinations the signed-in user is offered: the inline links on
 * a wide screen, the menu behind the navigation button on a narrow one.
 */
export async function navigationLinkNames(page: Page): Promise<string[]> {
  const menuButton = page.getByRole('button', { name: 'Open navigation menu' });
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  // Exactly one of the two is shown, depending on the screen width.
  await expect(menuButton.or(nav)).toBeVisible();

  if (await menuButton.isVisible()) {
    await menuButton.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const names = await menu.getByRole('menuitem').allInnerTexts();
    await closeMenu(page);
    return names.map((name) => name.trim());
  }
  const names = await nav.getByRole('link').allInnerTexts();
  return names.map((name) => name.trim());
}

/** How far the page's content sticks out past the viewport, in CSS pixels (0 = none). */
export async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const widest = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    return Math.max(0, widest - viewport);
  });
}

/** Make the app start in `language` on its next load in this page's context. */
export async function startInLanguage(page: Page, language: 'en' | 'ur'): Promise<void> {
  await page.addInitScript((value) => {
    window.localStorage.setItem('pk3d-lang', value);
  }, language);
}
