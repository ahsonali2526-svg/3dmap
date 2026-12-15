import { can, PERMISSIONS } from '@pk3d/shared/permissions';
import type { Role } from '@pk3d/shared/roles';
import { QueryClient } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { AppProviders } from '@/app/providers';

export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
}

interface RenderAppOptions {
  /** Routes to mount; defaults to a single route rendering `ui`. */
  routes?: RouteObject[];
  /** Initial URL. */
  path?: string;
  queryClient?: QueryClient;
}

type RenderAppResult = RenderResult & {
  queryClient: QueryClient;
  router: ReturnType<typeof createMemoryRouter>;
};

/** Render inside the real providers (query cache, direction, theme, toasts) and a memory router. */
export function renderApp(ui: ReactNode, options: RenderAppOptions = {}): RenderAppResult {
  const queryClient = options.queryClient ?? createTestQueryClient();
  const router = createMemoryRouter(options.routes ?? [{ path: '*', element: ui }], {
    initialEntries: [options.path ?? '/'],
  });
  const result = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...result, queryClient, router };
}

/** A `fetch` response carrying JSON, as our API sends it. */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Body of `GET /api/me` for a signed-in account, in the API's real shape. */
export function meResponseBody(user: { id: string; email: string; name: string; role: Role }) {
  return {
    user: { ...user, emailVerified: true, createdAt: '2026-01-01T00:00:00.000Z' },
    permissions: PERMISSIONS.filter((permission) => can(user.role, permission)),
    session: { expiresAt: '2027-01-01T00:00:00.000Z' },
  };
}
