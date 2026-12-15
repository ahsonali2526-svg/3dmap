import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { toast } from '@/stores/toasts';

/**
 * Registers the service worker (production builds only; it precaches the app
 * shell). A new version never takes over a page in use: the user is offered a
 * reload instead.
 */
function PwaUpdater() {
  const { t } = useTranslation();
  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW();
  const announcedRefresh = useRef(false);
  const announcedOffline = useRef(false);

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
    if (!offlineReady || announcedOffline.current) return;
    announcedOffline.current = true;
    toast({ variant: 'success', title: t('pwa.offlineReady') });
  }, [offlineReady, t]);

  return null;
}

export { PwaUpdater };
