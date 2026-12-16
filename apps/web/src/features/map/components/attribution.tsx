import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

/**
 * The credits of whatever is drawn right now. Always on screen: one line
 * (cut short with an ellipsis when it does not fit) that opens to the full
 * text. The credit strings are legal text from the map config and are shown
 * exactly as given, left to right; only the surrounding labels are translated.
 */
function Attribution({ lines, className }: { lines: readonly string[]; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const all = [...lines, t('map.attribution.engine')];

  return (
    <div
      role="group"
      aria-label={t('map.attribution.label')}
      className={cn(
        'pointer-events-auto max-w-full rounded-md border border-border/70 bg-card/88 text-[0.6875rem] leading-4 text-muted-foreground shadow-panel backdrop-blur-sm',
        className,
      )}
    >
      {open && (
        <ul id={listId} className="max-h-[40dvh] space-y-1.5 overflow-y-auto px-2 pt-1.5 pb-1">
          {all.map((line) => (
            <li key={line} dir="auto" className="text-pretty">
              {line}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={open ? t('map.attribution.hide') : t('map.attribution.show')}
        title={open ? t('map.attribution.hide') : t('map.attribution.show')}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className="flex min-h-6 w-full items-center gap-1 rounded-md px-2 py-0.5 text-start hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        {open ? (
          <span className="grow">{t('map.attribution.hide')}</span>
        ) : (
          // The collapsed line is the credits themselves, so they are visible without a click.
          <span dir="ltr" data-testid="map-attribution-line" className="min-w-0 grow truncate">
            {lines.join(' · ')}
          </span>
        )}
        {open ? (
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <ChevronUpIcon aria-hidden="true" className="size-3.5 shrink-0" />
        )}
      </button>
    </div>
  );
}

export { Attribution };
