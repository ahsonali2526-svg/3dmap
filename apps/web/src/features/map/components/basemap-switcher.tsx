import type { BasemapId, MapConfigResponse } from '@pk3d/shared/contracts/map';
import { CheckIcon, KeyRoundIcon, LockIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import { basemapOptions, thumbnailUrl, type BasemapOption } from '../map-config';

interface BasemapSwitcherProps {
  config: MapConfigResponse;
  /** The basemap being drawn (after any fallback); `null` when none is available. */
  activeId: BasemapId | null;
  /**
   * The basemap the store and the link ask for, when it differs from `activeId`
   * (a fallback). Choosing the drawn one then makes it the one asked for, so a
   * copied link shows what the person sees.
   */
  requestedId?: BasemapId;
  onSelect: (id: BasemapId) => void;
}

function Thumbnail({ option }: { option: BasemapOption }) {
  const [failed, setFailed] = useState(false);
  const url = option.config === null ? null : thumbnailUrl(option.config);

  if (!option.available || url === null || failed) {
    // No picture rather than a made-up one: a basemap that cannot be shown has no thumbnail.
    return (
      <span className="bg-graticule grid size-full place-items-center bg-muted text-muted-foreground">
        {!option.available && <LockIcon aria-hidden="true" className="size-5" />}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      decoding="async"
      draggable={false}
      onError={() => {
        setFailed(true);
      }}
      className="size-full bg-muted object-cover"
    />
  );
}

/**
 * Choose the basemap. Every basemap the product has is listed; one the
 * server cannot provide is shown disabled with the reason, and for a missing
 * key a link to the page that explains how to add it.
 */
function BasemapSwitcher({ config, activeId, requestedId, onSelect }: BasemapSwitcherProps) {
  const { t } = useTranslation();
  const name = useId();
  const options = basemapOptions(config);

  return (
    <fieldset>
      <legend className="eyebrow text-muted-foreground">{t('map.panel.basemap')}</legend>
      <ul className="mt-2 grid grid-cols-2 gap-2">
        {options.map((option) => {
          const label = t(`map.basemaps.${option.id}`);
          const selected = option.available && option.id === activeId;
          const reasonId = `${name}-${option.id}-reason`;
          return (
            <li key={option.id} data-basemap={option.id} data-available={option.available}>
              <label
                className={cn(
                  'group relative flex flex-col overflow-hidden rounded-lg border bg-card transition-colors',
                  'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring',
                  option.available
                    ? 'cursor-pointer hover:border-primary/70'
                    : 'cursor-not-allowed',
                  selected ? 'border-primary ring-1 ring-primary' : 'border-border',
                )}
              >
                <input
                  type="radio"
                  name={name}
                  value={option.id}
                  checked={selected}
                  disabled={!option.available}
                  aria-describedby={option.available ? undefined : reasonId}
                  onChange={() => {
                    onSelect(option.id);
                  }}
                  // A checked radio fires no change event: confirming the fallback
                  // that is drawn in place of an unavailable basemap needs a click.
                  onClick={() => {
                    if (selected && requestedId !== undefined && requestedId !== option.id) {
                      onSelect(option.id);
                    }
                  }}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    'block aspect-[16/10] w-full overflow-hidden',
                    !option.available && 'opacity-60',
                  )}
                >
                  <Thumbnail option={option} />
                </span>
                <span className="flex min-h-9 items-center justify-between gap-1 px-2 py-1 text-sm font-medium">
                  <span className={cn(!option.available && 'text-muted-foreground')}>{label}</span>
                  {selected && <CheckIcon aria-hidden="true" className="size-4 text-primary" />}
                </span>
              </label>
              {option.reason !== null && (
                <p id={reasonId} className="mt-1 text-xs leading-snug text-muted-foreground">
                  {option.reason === 'missing_key' || option.reason === 'provider_terms' ? (
                    // Both are settled on the keys page, which says what to do.
                    <Link
                      to="/settings/keys"
                      aria-label={t('map.basemaps.keysLinkFor', { name: label })}
                      className="inline-flex min-h-6 items-center gap-1 rounded-sm text-marker underline underline-offset-2 hover:no-underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <KeyRoundIcon aria-hidden="true" className="size-3.5 shrink-0" />
                      {t(`map.basemaps.${option.reason}`)}
                    </Link>
                  ) : (
                    <>
                      {t('map.basemaps.not_built')}
                      {option.config?.buildCommand !== undefined && (
                        <span data-build-command className="mt-0.5 block">
                          {t('map.basemaps.buildWith')}{' '}
                          <code dir="ltr" className="font-mono break-all">
                            {option.config.buildCommand}
                          </code>
                        </span>
                      )}
                    </>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export { BasemapSwitcher };
