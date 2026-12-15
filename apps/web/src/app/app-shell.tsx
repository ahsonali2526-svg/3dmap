import type { SessionUser } from '@pk3d/shared/contracts/me';
import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router';
import { OfflineBanner } from '@/features/system/offline-banner';
import { TopBar } from './top-bar';

/**
 * The signed-in frame: offline strip, top bar, and one content area that the
 * active route fills edge to edge (the map) or scrolls inside (pages).
 */
function AppShell({ user }: { user: SessionUser }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        {t('common.skipToContent')}
      </a>
      <OfflineBanner />
      <TopBar user={user} />
      <main id="main" tabIndex={-1} className="relative min-h-0 flex-1 outline-none">
        <Outlet />
      </main>
    </div>
  );
}

export { AppShell };
