import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react';
import { Fragment, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { creditSegments, type Credit } from '../map-config';

/** Written into the build by apps/web/scripts/third-party-notices.ts. */
const SOFTWARE_NOTICES_URL = '/licenses/THIRD-PARTY-NOTICES.txt';

/** One credit: its text exactly as given, with the parts the licence wants linked as links. */
function CreditText({ credit }: { credit: Credit }) {
  return (
    <>
      {creditSegments(credit.text, credit.links).map((segment, index) =>
        segment.url === undefined ? (
          <Fragment key={index}>{segment.text}</Fragment>
        ) : (
          <a
            key={index}
            href={segment.url}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm underline decoration-current/50 underline-offset-2 hover:text-foreground hover:decoration-current focus-visible:outline-2 focus-visible:outline-ring"
          >
            {segment.text}
          </a>
        ),
      )}
    </>
  );
}

/**
 * The credits of whatever is drawn right now. Always on screen: one line
 * (cut short with an ellipsis when it does not fit) that opens to the full
 * text. The credit strings are legal text from the map config and are shown
 * exactly as given, left to right; where a licence asks for a link to the
 * source (OpenStreetMap's copyright page, OpenMapTiles), that part is a link.
 * Only the surrounding labels are translated.
 */
function Attribution({ credits, className }: { credits: readonly Credit[]; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const softwareText = t('map.attribution.software');
  const all: Credit[] = [
    ...credits,
    { text: t('map.attribution.engine'), links: [] },
    // The licences of every package the app ships, written at build time.
    { text: softwareText, links: [{ text: softwareText, url: SOFTWARE_NOTICES_URL }] },
  ];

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
          {all.map((credit) => (
            <li key={credit.text} dir="auto" className="text-pretty">
              <CreditText credit={credit} />
            </li>
          ))}
        </ul>
      )}
      {/* The links live beside the button, not inside it: a link in a button cannot be followed. */}
      <div className="flex min-h-6 items-center">
        {open ? (
          <span className="grow px-2 py-0.5">{t('map.attribution.hide')}</span>
        ) : (
          // The collapsed line is the credits themselves, so they are visible without a click.
          <p
            dir="ltr"
            data-testid="map-attribution-line"
            className="min-w-0 grow truncate py-0.5 ps-2"
          >
            {credits.map((credit, index) => (
              <Fragment key={credit.text}>
                {index > 0 && ' · '}
                <CreditText credit={credit} />
              </Fragment>
            ))}
          </p>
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
          className="flex size-6 shrink-0 items-center justify-center rounded-md hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {open ? (
            <ChevronDownIcon aria-hidden="true" className="size-3.5" />
          ) : (
            <ChevronUpIcon aria-hidden="true" className="size-3.5" />
          )}
        </button>
      </div>
    </div>
  );
}

export { Attribution };
