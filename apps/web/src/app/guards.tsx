import type { Permission } from '@pk3d/shared/permissions';
import { can } from '@pk3d/shared/permissions';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation } from 'react-router';
import { StatusScreen } from '@/components/layout/status-screen';
import { Button } from '@/components/ui/button';
import { useSessionQuery, useSessionUser } from '@/features/auth/session';
import { AppShell } from './app-shell';

/** Only same-app paths may be used as a post-login destination (no open redirect). */
export function safeNextPath(value: string | null): string {
  if (value === null || !value.startsWith('/') || value.startsWith('//')) return '/';
  if (value.startsWith('/login')) return '/';
  return value;
}

function SessionPending() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="bg-graticule grid h-dvh place-items-center bg-background p-4 text-sm text-muted-foreground"
    >
      <p className="animate-pulse">{t('session.checking')}</p>
    </div>
  );
}

/**
 * Layout route for everything behind sign-in. Waits for `GET /api/me`, sends
 * signed-out visitors to `/login?next=...`, and otherwise renders the shell.
 */
function RequireSession() {
  const { t } = useTranslation();
  const location = useLocation();
  const session = useSessionQuery();

  if (session.isPending) return <SessionPending />;

  if (session.isError) {
    return (
      <StatusScreen className="h-dvh" title={t('session.errorTitle')} body={t('session.errorBody')}>
        <Button
          onClick={() => void session.refetch()}
          disabled={session.isFetching}
          aria-busy={session.isFetching}
        >
          {t('common.retry')}
        </Button>
      </StatusScreen>
    );
  }

  if (session.data === null) {
    // The fragment is kept too: a shared map link survives the trip through sign-in.
    const next = `${location.pathname}${location.search}${location.hash}`;
    const search = next === '/' ? '' : `?next=${encodeURIComponent(next)}`;
    return <Navigate to={`/login${search}`} replace />;
  }

  return <AppShell user={session.data} />;
}

/**
 * Renders `children` only for roles that hold `permission` (per the shared
 * permission table). Everyone else gets a "no access" page; the page's own
 * code and data requests never run. The API enforces the same permission.
 */
function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const user = useSessionUser();

  if (!can(user?.role, permission)) {
    return (
      <StatusScreen
        code={t('forbidden.code')}
        title={t('forbidden.title')}
        body={t('forbidden.body')}
      >
        <Button asChild>
          <Link to="/">{t('notFound.home')}</Link>
        </Button>
      </StatusScreen>
    );
  }
  return children;
}

export { RequirePermission, RequireSession };
