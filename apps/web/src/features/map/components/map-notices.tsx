import { CircleAlertIcon, InfoIcon, XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

export interface MapNotice {
  /** Stable id: a notice that was dismissed stays dismissed until its cause changes. */
  id: string;
  tone: 'info' | 'warning';
  title: string;
  body: string;
}

interface MapNoticesProps {
  notices: readonly MapNotice[];
  onDismiss: (id: string) => void;
}

/**
 * Things the person must be told about the map itself: no terrain here, a
 * basemap that is not available, tiles that failed. Shown over the map, never
 * instead of it, and announced to screen readers.
 */
function MapNotices({ notices, onDismiss }: MapNoticesProps) {
  const { t } = useTranslation();
  return (
    // The live region stays mounted so that a notice is announced when it appears.
    <div
      role="status"
      aria-live="polite"
      aria-label={t('map.notices.label')}
      className="pointer-events-none flex w-full flex-col items-center gap-2"
    >
      {notices.map((notice) => {
        const Icon = notice.tone === 'warning' ? CircleAlertIcon : InfoIcon;
        return (
          <div
            key={notice.id}
            data-notice={notice.id}
            className={cn(
              'pointer-events-auto flex w-full max-w-md items-start gap-2.5 rounded-lg border bg-card/96 py-2 ps-3 pe-1 text-sm shadow-pop backdrop-blur-sm',
              notice.tone === 'warning' ? 'border-marker/50' : 'border-border',
            )}
          >
            <Icon
              aria-hidden="true"
              className={cn(
                'mt-0.5 size-4 shrink-0',
                notice.tone === 'warning' ? 'text-marker' : 'text-muted-foreground',
              )}
            />
            <div className="min-w-0 grow py-0.5">
              <p className="leading-snug font-semibold">{notice.title}</p>
              <p className="mt-0.5 leading-snug text-muted-foreground">{notice.body}</p>
            </div>
            <button
              type="button"
              aria-label={`${t('common.dismiss')}: ${notice.title}`}
              onClick={() => {
                onDismiss(notice.id);
              }}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <XIcon aria-hidden="true" className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export { MapNotices };
