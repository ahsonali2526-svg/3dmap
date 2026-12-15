import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { toast } from '@/stores/toasts';

/**
 * Registers the service worker (production builds only; it precaches the app
 * shell). A new version never takes over a page in use: the user is offered a
 * reload instead.
 *
 * The first-install toast promises only what is true today: cached files make
 * the next load faster. It does NOT say the app works offline, because every
 * signed-in screen first checks the session with the server (app/guards.tsx)
 * and shows "We could not reach the server" without a connection.
 */
function PwaUpdater() {
  const { t } = useTranslation();
  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW();
  const announcedRefresh = useRef(false);
  const announcedInstalled = useRef(false);

  useEffect(() => {
    if (!needRefresh || announcedRefresh.current) return;
    announcedRefresh.current = true;
    toast({
      variant: 'info',
      title: t('pwa.updateTitle'),
      description: t('pwa.updateBody'),
      duration: 24 * 60 * 60 * 1000,
      action: {
        label: t('pwa.reload'),
        onAction: () => {
          void updateServiceWorker(true);
        },
      },
    });
  }, [needRefresh, t, updateServiceWorker]);

  useEffect(() => {
    // workbox calls this state "offline ready": the shell's files are cached.
    if (!offlineReady || announcedInstalled.current) return;
    announcedInstalled.current = true;
    toast({ variant: 'success', title: t('pwa.installed') });
  }, [offlineReady, t]);

  return null;
}

export { PwaUpdater };
