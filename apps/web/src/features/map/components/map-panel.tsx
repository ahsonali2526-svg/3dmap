import type { BasemapId } from '@pk3d/shared/contracts/map';
import { LayersIcon, Link2Icon, XIcon } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/stores/toasts';
import { COORDINATE_FORMATS } from '../lib/coordinates';
import { useMap } from '../map-context';
import { useMapStore } from '../map-store';
import { EXAGGERATION_MAX, EXAGGERATION_MIN, EXAGGERATION_STEP } from '../url-state';
import { BasemapSwitcher } from './basemap-switcher';
import { ControlButton } from './control-button';
import { LayersControl } from './layers-control';

function ExaggerationControl({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const exaggeration = useMapStore((state) => state.exaggeration);
  const setExaggeration = useMapStore((state) => state.setExaggeration);
  const { config } = useMap();
  const headingId = useId();
  // One decimal, Western digits: the same text that goes into the link.
  const value = exaggeration.toFixed(1).replace(/\.0$/, '');

  return (
    <section aria-labelledby={headingId}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={headingId} className="eyebrow text-muted-foreground">
          {t('map.panel.exaggeration')}
        </h3>
        <output data-testid="map-exaggeration-value" className="text-sm font-semibold tabular-nums">
          {t('map.panel.exaggerationValue', { value })}
        </output>
      </div>
      <Slider
        min={EXAGGERATION_MIN}
        max={EXAGGERATION_MAX}
        step={EXAGGERATION_STEP}
        value={[exaggeration]}
        disabled={disabled}
        thumbLabel={t('map.panel.exaggeration')}
        thumbValueText={t('map.panel.exaggerationSpoken', { value })}
        onValueChange={([next]) => {
          if (next !== undefined) setExaggeration(Math.round(next * 10) / 10);
        }}
      />
      <p className="text-xs leading-snug text-muted-foreground">
        {disabled ? t('map.panel.exaggerationNoTerrain') : t('map.panel.exaggerationHint')}
      </p>
      {config.terrain.available && config.terrain.coverageNote !== '' && (
        <p className="mt-2 text-xs leading-snug text-muted-foreground">
          <span className="font-medium text-foreground">{t('map.panel.coverage')}: </span>
          {/* Written by the server operator, in the language they wrote it in. */}
          <span dir="auto">{config.terrain.coverageNote}</span>
        </p>
      )}
    </section>
  );
}

function CoordinateFormatControl() {
  const { t } = useTranslation();
  const format = useMapStore((state) => state.coordinateFormat);
  const setFormat = useMapStore((state) => state.setCoordinateFormat);
  const name = useId();

  return (
    <fieldset>
      <legend className="eyebrow text-muted-foreground">{t('map.panel.coordinates')}</legend>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {COORDINATE_FORMATS.map((option) => (
          <label
            key={option}
            className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border px-2 text-center text-sm leading-tight has-checked:border-primary has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
          >
            <input
              type="radio"
              name={name}
              value={option}
              checked={format === option}
              onChange={() => {
                setFormat(option);
              }}
              className="sr-only"
            />
            {t(`map.panel.${option}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function CopyLinkButton() {
  const { t } = useTranslation();
  const { actions } = useMap();

  const copy = async (): Promise<void> => {
    const link = actions.currentLink();
    try {
      // Not available on plain-http origins other than localhost, or when the permission is refused.
      await navigator.clipboard.writeText(link);
      toast({
        variant: 'success',
        title: t('map.panel.linkCopied'),
        description: t('map.panel.linkCopiedBody'),
      });
    } catch {
      toast({
        variant: 'error',
        title: t('map.panel.linkCopyFailed'),
        description: t('map.panel.linkCopyFailedBody'),
      });
    }
  };

  return (
    <Button variant="secondary" className="h-11 w-full" onClick={() => void copy()}>
      <Link2Icon aria-hidden="true" />
      {t('map.panel.copyLink')}
    </Button>
  );
}

interface MapPanelProps {
  /** The basemap being drawn; `null` when none is available. */
  activeBasemap: BasemapId | null;
}

/**
 * Map settings: basemap, terrain exaggeration, coordinate format, share.
 * On a phone it is a sheet that rises from the bottom edge; from the `sm`
 * width up it is a card under its toggle button. It never covers the whole
 * map and does not trap focus: the map stays usable beside it.
 */
function MapPanel({ activeBasemap }: MapPanelProps) {
  const { t } = useTranslation();
  const { config } = useMap();
  const open = useMapStore((state) => state.panelOpen);
  const setOpen = useMapStore((state) => state.setPanelOpen);
  const setBasemap = useMapStore((state) => state.setBasemap);
  const requestedBasemap = useMapStore((state) => state.basemap);
  const titleId = useId();
  const panelId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);

  // Opening moves focus into the panel so keyboard and screen-reader users land in it.
  useEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);

  const close = (): void => {
    setOpen(false);
    toggle.current?.focus({ preventScroll: true });
  };

  return (
    <>
      <ControlButton
        ref={toggle}
        aria-label={t('map.controls.settings')}
        title={t('map.controls.settings')}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-pressed={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <LayersIcon aria-hidden="true" />
      </ControlButton>

      {open && (
        <section
          ref={panel}
          id={panelId}
          tabIndex={-1}
          aria-labelledby={titleId}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
          }}
          className={[
            'pointer-events-auto z-30 flex flex-col border-border bg-card text-card-foreground shadow-pop outline-none',
            // Phone: bottom sheet across the full width, above the home indicator.
            'fixed inset-x-0 bottom-0 max-h-[72dvh] rounded-t-2xl border-t',
            'animate-in duration-200 slide-in-from-bottom-4 fade-in-0',
            // Wider screens: a card under the toggle button. Its height leaves the scale bar and
            // the position readout below it uncovered (17.5rem: app header, toggle, those two).
            'sm:absolute sm:inset-x-auto sm:start-0 sm:top-13 sm:bottom-auto sm:max-h-[max(16rem,calc(100dvh-17.5rem))] sm:w-80 sm:rounded-xl sm:border sm:slide-in-from-bottom-0 sm:slide-in-from-top-2',
          ].join(' ')}
        >
          <div
            aria-hidden="true"
            className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border sm:hidden"
          />
          <header className="flex shrink-0 items-center justify-between gap-2 py-1 ps-4 pe-2">
            <h2 id={titleId} className="font-display text-base font-semibold">
              {t('map.panel.title')}
            </h2>
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label={t('map.panel.close')}
              onClick={close}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </header>
          {/* Physical paddings: the display cut-outs they avoid do not move with the text direction. */}
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto overscroll-contain pt-1 pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-4 sm:pb-4">
            <BasemapSwitcher
              config={config}
              activeId={activeBasemap}
              requestedId={requestedBasemap}
              onSelect={setBasemap}
            />
            <LayersControl />
            <ExaggerationControl disabled={!config.terrain.available} />
            <CoordinateFormatControl />
            <section aria-label={t('map.panel.share')}>
              <CopyLinkButton />
            </section>
          </div>
        </section>
      )}
    </>
  );
}

export { MapPanel };
