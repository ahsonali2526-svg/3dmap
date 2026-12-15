import { WifiOffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOnline } from '@/lib/use-online';

/** A strip across the top of the app while the browser reports no connection. */
function OfflineBanner() {
  const { t } = useTranslation();
  const online = useOnline();

  // The live region stays mounted so the message is announced when it appears.
  return (
    <div role="status" aria-live="polite">
      {!online && (
        <div className="flex items-start justify-center gap-2 bg-marker px-4 py-2 text-sm font-medium text-marker-foreground">
          <WifiOffIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p>{t('offline.banner')}</p>
        </div>
      )}
    </div>
  );
}

export { OfflineBanner };
