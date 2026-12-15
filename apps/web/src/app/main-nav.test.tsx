import type { Role } from '@pk3d/shared/roles';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { jsonResponse, meResponseBody, renderApp } from '@/test/render';
import { routes } from './routes';
import { MainNav, MainNavMenu } from './main-nav';

function linkNames(): string[] {
  const nav = screen.getByRole('navigation', { name: 'Main navigation' });
  return within(nav)
    .getAllByRole('link')
    .map((link) => link.textContent);
}

describe('MainNav', () => {
  it('shows an administrator every destination', () => {
    renderApp(<MainNav role="admin" />);
    expect(linkNames()).toEqual(['Map', 'Users', 'Audit log', 'Provider keys']);
  });

  it.each(['editor', 'viewer'] as const)('hides the admin pages from a %s', (role) => {
    renderApp(<MainNav role={role} />);
    expect(linkNames()).toEqual(['Map', 'Provider keys']);
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Audit log' })).not.toBeInTheDocument();
  });

  it('shows only the map link without a role', () => {
    renderApp(<MainNav role={null} />);
    expect(linkNames()).toEqual(['Map']);
  });

  it('marks the current page', () => {
    renderApp(<MainNav role="admin" />, { path: '/admin/users' });
    expect(screen.getByRole('link', { name: 'Users' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Map' })).not.toHaveAttribute('aria-current');
  });

  it('offers the same permission-filtered links in the small-screen menu', async () => {
    const user = userEvent.setup();
    renderApp(<MainNavMenu role="viewer" />);
    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Map', 'Provider keys']);
  });
});

describe('route guards', () => {
  function stubApi(role: Role | null) {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === '/api/me') {
        return Promise.resolve(
          role === null
            ? jsonResponse({ code: 'unauthenticated', message: 'No session' }, 401)
            : jsonResponse(
                meResponseBody({ id: 'u1', email: 'a@example.com', name: 'Ayesha Khan', role }),
              ),
        );
      }
      if (url === '/api/admin/users')
        return Promise.resolve(jsonResponse({ items: [], page: 1, pageSize: 50, total: 0 }));
      return Promise.resolve(jsonResponse({ code: 'not_found', message: 'Not found' }, 404));
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('lets an administrator open /admin/users', async () => {
    stubApi('admin');
    renderApp(null, { routes, path: '/admin/users' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Users' })).toBeInTheDocument();
  });

  it('refuses /admin/users to a viewer and never requests the user list', async () => {
    const fetchMock = stubApi('viewer');
    renderApp(null, { routes, path: '/admin/users' });
    expect(
      await screen.findByRole('heading', { name: 'You do not have access to this page' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Users' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([input]) => input)).not.toContain('/api/admin/users');
  });

  it('refuses /admin/audit to an editor', async () => {
    stubApi('editor');
    renderApp(null, { routes, path: '/admin/audit' });
    expect(
      await screen.findByRole('heading', { name: 'You do not have access to this page' }),
    ).toBeInTheDocument();
  });

  it('sends a signed-out visitor to the login page and remembers the destination', async () => {
    stubApi(null);
    const { router } = renderApp(null, { routes, path: '/settings/keys' });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?next=%2Fsettings%2Fkeys');
  });

  it('shows the shell with the Phase 1 notice at / and a 404 for unknown paths', async () => {
    stubApi('viewer');
    const { router } = renderApp(null, { routes, path: '/' });
    expect(
      await screen.findByRole('heading', { name: '3D map arrives in Phase 1' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Account menu/ })).toBeInTheDocument();

    await router.navigate('/no-such-page');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
