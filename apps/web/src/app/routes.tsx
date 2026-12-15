import type { ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import { AuditPage } from '@/features/admin/audit-page';
import { UsersPage } from '@/features/admin/users-page';
import { LoginPage } from '@/features/auth/login-page';
import { MapPlaceholder } from '@/features/map/map-placeholder';
import { KeysPage } from '@/features/settings/keys-page';
import { navItem } from '@/lib/nav';
import { RequirePermission, RequireSession } from './guards';
import { NotFoundPage } from './not-found-page';
import { RouteError } from './route-error';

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
          { index: true, element: <MapPlaceholder /> },
          { path: 'admin/users', element: guarded('users', <UsersPage />) },
          { path: 'admin/audit', element: guarded('audit', <AuditPage />) },
          { path: 'settings/keys', element: guarded('keys', <KeysPage />) },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
