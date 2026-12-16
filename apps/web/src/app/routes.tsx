import { lazy, Suspense, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RouteObject } from 'react-router';
import { AuditPage } from '@/features/admin/audit-page';
import { UsersPage } from '@/features/admin/users-page';
import { LoginPage } from '@/features/auth/login-page';
import { KeysPage } from '@/features/settings/keys-page';
import { navItem } from '@/lib/nav';
import { RequirePermission, RequireSession } from './guards';
import { NotFoundPage } from './not-found-page';
import { RouteError } from './route-error';

// The map page and, behind it, the 3D engine are fetched when the map is first
// opened. The sign-in page and the admin pages never download them.
const MapPage = lazy(() =>
  import('@/features/map/map-page').then((module) => ({ default: module.MapPage })),
);

function MapRouteFallback() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="bg-graticule absolute inset-0 grid place-items-center p-4 text-sm text-muted-foreground"
    >
      <p className="animate-pulse">{t('map.loading')}</p>
    </div>
  );
}

function MapRoute() {
  return (
    <Suspense fallback={<MapRouteFallback />}>
      <MapPage />
    </Suspense>
  );
}

/** A page that needs the permission of its nav entry (one source for link and guard). */
function guarded(id: 'users' | 'audit' | 'keys', page: ReactNode): ReactNode {
  const { permission } = navItem(id);
  return permission === null ? (
    page
  ) : (
    <RequirePermission permission={permission}>{page}</RequirePermission>
  );
}

export const routes: RouteObject[] = [
  {
    errorElement: <RouteError />,
    children: [
      { path: '/login', element: <LoginPage /> },
      {
        element: <RequireSession />,
        children: [
          { index: true, element: <MapRoute /> },
          { path: 'admin/users', element: guarded('users', <UsersPage />) },
          { path: 'admin/audit', element: guarded('audit', <AuditPage />) },
          { path: 'settings/keys', element: guarded('keys', <KeysPage />) },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
