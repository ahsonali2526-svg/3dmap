import type { MapLayerConfig } from '@pk3d/shared/contracts/map';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Slider } from '@/components/ui/slider';
import { isolate } from '@/lib/utils';
import { layerRegistry } from '@/engine';
import { useMap } from '../map-context';
import { useMapStore } from '../map-store';

/** The key drawn under a layer that is on, so the reader knows what its styles mean. */
type LegendEntry =
  | { kind: 'text'; className: string; key: string }
  | { kind: 'line'; color: string; width: number; key: string };

const LEGENDS: Record<string, LegendEntry[]> = {
  places: [
    {
      kind: 'text',
      className: 'font-bold text-foreground',
      key: 'map.layers.places.legend.cities',
    },
    { kind: 'text', className: 'text-muted-foreground', key: 'map.layers.places.legend.towns' },
    {
      kind: 'text',
      className: 'italic text-sky-600 dark:text-sky-300',
      key: 'map.layers.places.legend.water',
    },
    {
      kind: 'text',
      className: 'text-amber-700 dark:text-amber-200',
      key: 'map.layers.places.legend.mountains',
    },
  ],
  // The same colours and widths as engine/layers/boundaries.ts draws.
  boundaries: [
    { kind: 'line', color: '#ffffff', width: 3, key: 'map.layers.boundaries.legend.country' },
    { kind: 'line', color: '#ffd166', width: 2.2, key: 'map.layers.boundaries.legend.provinces' },
    { kind: 'line', color: '#e2e8f0', width: 1.4, key: 'map.layers.boundaries.legend.districts' },
    { kind: 'line', color: '#a8b3c2', width: 1, key: 'map.layers.boundaries.legend.tehsils' },
  ],
};

function LegendSwatch({ entry }: { entry: LegendEntry }) {
  if (entry.kind === 'text') {
    return (
      <span aria-hidden="true" className={`w-6 text-center ${entry.className}`}>
        Aa
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex w-6 items-center rounded-sm bg-slate-700 px-0.5 py-1.5"
    >
      <span
        className="block w-full rounded-full"
        style={{ height: `${String(entry.width)}px`, backgroundColor: entry.color }}
      />
    </span>
  );
}

function LayerRow({ id, config }: { id: string; config: MapLayerConfig | undefined }) {
  const { t } = useTranslation();
  const definition = layerRegistry.get(id);
  const active = useMapStore((state) => state.layers.find((layer) => layer.id === id));
  const error = useMapStore((state) => state.layerErrors[id]);
  const toggleLayer = useMapStore((state) => state.toggleLayer);
  const setOpacity = useMapStore((state) => state.setLayerOpacity);
  const checkboxId = useId();
  const detailId = useId();
  if (definition === undefined) return null;

  const available = config?.available === true;
  const title = t(definition.titleKey as 'map.layers.places.title');
  const dataset = config?.dataset ?? null;
  const percent = Math.round((active?.opacity ?? 1) * 100);

  return (
    <li data-layer={id} data-available={available} className="rounded-lg border border-border p-3">
      <div className="flex items-start gap-3">
        <input
          id={checkboxId}
          type="checkbox"
          checked={active !== undefined}
          disabled={!available}
          aria-describedby={detailId}
          onChange={(event) => {
            toggleLayer(id, event.target.checked);
          }}
          className="mt-0.5 size-5 shrink-0 accent-primary disabled:cursor-not-allowed"
        />
        <div className="min-w-0 grow">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={checkboxId} className="text-sm font-medium">
              {title}
            </label>
            {definition.badge !== undefined && (
              <Badge variant="marker">{t(`map.layers.badges.${definition.badge}`)}</Badge>
            )}
            {dataset?.status === 'provisional' && (
              <Badge variant="marker">{t('map.layers.badges.provisional')}</Badge>
            )}
          </div>
          <p id={detailId} className="mt-1 text-xs leading-snug text-muted-foreground">
            {available && dataset !== null
              ? t('map.layers.dataset', {
                  title: isolate(dataset.title),
                  count: dataset.records,
                  records: dataset.records.toLocaleString(),
                })
              : config?.buildCommand === undefined
                ? t('map.layers.notBuilt')
                : t('map.layers.notBuiltWith', { command: isolate(config.buildCommand) })}
          </p>
          {error !== undefined && (
            <p role="status" className="mt-1 text-xs font-medium text-destructive">
              {error === 'not_built' ? t('map.layers.notBuilt') : t('map.layers.failed')}
            </p>
          )}
        </div>
      </div>
      {active !== undefined && (
        <div className="mt-2 ps-8">
          <div className="flex items-baseline justify-between text-xs text-muted-foreground">
            <span>{t('map.layers.opacity')}</span>
            <output className="tabular-nums">{t('map.layers.percent', { value: percent })}</output>
          </div>
          <Slider
            min={0}
            max={1}
            step={0.05}
            value={[active.opacity]}
            thumbLabel={t('map.layers.opacityOf', { layer: title })}
            thumbValueText={t('map.layers.percent', { value: percent })}
            onValueChange={([next]) => {
              if (next !== undefined) setOpacity(id, Math.round(next * 100) / 100);
            }}
          />
          {LEGENDS[id] !== undefined && (
            <ul
              aria-label={t('map.layers.legend', { layer: title })}
              className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1"
            >
              {LEGENDS[id].map((entry) => (
                <li key={entry.key} className="flex items-center gap-2 text-xs">
                  <LegendSwatch entry={entry} />
                  {t(entry.key as 'map.layers.places.legend.cities')}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** Data layers: switch each on or off, set how strongly it shows, read its key and source. */
function LayersControl() {
  const { t } = useTranslation();
  const { config } = useMap();
  const headingId = useId();
  const ids = layerRegistry.ids();
  if (ids.length === 0) return null;

  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className="eyebrow text-muted-foreground">
        {t('map.layers.title')}
      </h3>
      <ul className="mt-2 flex flex-col gap-2">
        {ids.map((id) => (
          <LayerRow key={id} id={id} config={config.layers.find((layer) => layer.id === id)} />
        ))}
      </ul>
    </section>
  );
}

export { LayersControl };
