import type { AdminUser } from '@pk3d/shared/contracts/admin-users';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { jsonResponse, meResponseBody, renderApp } from '@/test/render';
import { USERS_PAGE_SIZE } from './users-api';
import { UsersPage } from './users-page';

const ADMIN = {
  id: 'u-000',
  email: 'admin@example.org',
  name: 'Seeded Admin',
  role: 'admin',
} as const;

/** 60 accounts, newest first; the seeded administrator is the oldest, so it is last. */
const ACCOUNTS: AdminUser[] = Array.from({ length: 60 }, (_, index): AdminUser => {
  const n = 59 - index;
  return {
    id: `u-${String(n).padStart(3, '0')}`,
    email: n === 0 ? ADMIN.email : `person${n}@example.org`,
    name: n === 0 ? ADMIN.name : `Person ${n}`,
    role: n === 0 ? 'admin' : 'viewer',
    disabled: false,
    disabledReason: null,
    emailVerified: true,
    createdAt: new Date(Date.UTC(2026, 0, 1 + n)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 0, 1 + n)).toISOString(),
  };
});

/** A stand-in for the API: pages and searches the fixture the way the server does. */
function stubApi() {
  const requests: URL[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const href = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const url = new URL(href, 'http://localhost');
    if (url.pathname === '/api/me') return Promise.resolve(jsonResponse(meResponseBody(ADMIN)));
    requests.push(url);
    const page = Number(url.searchParams.get('page') ?? '1');
    const pageSize = Number(url.searchParams.get('pageSize') ?? '50');
    const search = (url.searchParams.get('search') ?? '').toLowerCase();
    const matching = ACCOUNTS.filter(
      (user) =>
        user.email.toLowerCase().includes(search) || user.name.toLowerCase().includes(search),
    );
    return Promise.resolve(
      jsonResponse({
        items: matching.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        total: matching.length,
      }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return requests;
}

function rowNames(): string[] {
  const table = screen.getByRole('table');
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]?.textContent ?? '');
}

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('UsersPage', () => {
  it('asks for one page at a time and says how many accounts there are', async () => {
    const requests = stubApi();
    renderApp(<UsersPage />);

    await screen.findByRole('table');
    expect(requests[0]?.searchParams.get('page')).toBe('1');
    expect(requests[0]?.searchParams.get('pageSize')).toBe(String(USERS_PAGE_SIZE));
    expect(rowNames()).toHaveLength(USERS_PAGE_SIZE);
    expect(screen.getByText(`Showing 1–${USERS_PAGE_SIZE} of 60 accounts`)).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
  });

  it('reaches the oldest accounts, including the seeded administrator, by paging', async () => {
    stubApi();
    const user = userEvent.setup();
    renderApp(<UsersPage />);
    await screen.findByRole('table');
    expect(screen.queryByText(ADMIN.email)).not.toBeInTheDocument();

    const pages = screen.getByRole('navigation', { name: 'Pages of accounts' });
    await user.click(within(pages).getByRole('button', { name: 'Next' }));
    await screen.findByText('Page 2 of 3');
    await user.click(within(pages).getByRole('button', { name: 'Next' }));
    await screen.findByText('Showing 51–60 of 60 accounts');

    expect(rowNames()).toHaveLength(10);
    expect(screen.getByText(ADMIN.email)).toBeInTheDocument();
    expect(within(pages).getByRole('button', { name: 'Next' })).toBeDisabled();

    await user.click(within(pages).getByRole('button', { name: 'Previous' }));
    await screen.findByText('Page 2 of 3');
  });

  it('searches by name or email on the server and returns to the first page', async () => {
    const requests = stubApi();
    const user = userEvent.setup();
    renderApp(<UsersPage />);
    await screen.findByRole('table');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Page 2 of 3');

    await user.type(
      screen.getByRole('searchbox', { name: 'Search accounts by name or email address' }),
      'seeded',
    );
    await screen.findByText('Showing 1–1 of 1 accounts');
    expect(rowNames()).toHaveLength(1);
    expect(screen.getByText(ADMIN.email)).toBeInTheDocument();
    const last = requests.at(-1);
    expect(last?.searchParams.get('search')).toBe('seeded');
    expect(last?.searchParams.get('page')).toBe('1');
    // One page of results needs no pager.
    expect(screen.queryByRole('navigation', { name: 'Pages of accounts' })).not.toBeInTheDocument();
  });

  it('says so when nothing matches, without calling it an empty system', async () => {
    stubApi();
    const user = userEvent.setup();
    renderApp(<UsersPage />);
    await screen.findByRole('table');

    await user.type(screen.getByRole('searchbox'), 'zzz-nobody');
    await screen.findByText('No account matches “zzz-nobody”.');
    expect(screen.queryByText('No accounts yet.')).not.toBeInTheDocument();

    await user.clear(screen.getByRole('searchbox'));
    await waitFor(() => {
      expect(rowNames()).toHaveLength(USERS_PAGE_SIZE);
    });
  });

  it('is translated to Urdu', async () => {
    stubApi();
    await i18n.changeLanguage('ur');
    renderApp(<UsersPage />);
    await screen.findByRole('table');
    expect(screen.getByRole('navigation', { name: 'اکاؤنٹس کے صفحات' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'اگلا' })).toBeEnabled();
    expect(
      screen.getByRole('searchbox', { name: 'نام یا ای میل سے اکاؤنٹ تلاش کریں' }),
    ).toBeInTheDocument();
  });
});
