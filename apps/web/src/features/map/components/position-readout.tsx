import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GroundPosition, MapEngine } from '@/engine';
import { useFormatters } from '@/i18n/format';
import { formatCoordinates, roundElevation } from '../lib/coordinates';
import { elevationAt, geoidGridSchema, type GeoidGrid } from '../lib/geoid';
import { useMap, useViewChange } from '../map-context';
import { useMapStore } from '../map-store';

type Source = 'pointer' | 'tap' | 'center';

/** How long the point must stay put before its elevation is read. */
const SAMPLE_DELAY_MS = 120;
/** Below this many metres per pixel the terrain on screen is at (or near) full detail. */
const DETAILED_BELOW = 30;

/** The geoid grid, when the server offers one. A failure only means heights stay ellipsoidal. */
function useGeoid(url: string | undefined): GeoidGrid | null {
  const query = useQuery({
    queryKey: ['map', 'geoid', url],
    enabled: url !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
    queryFn: async ({ signal }) => {
      const response = await fetch(url ?? '', { signal, credentials: 'same-origin' });
      if (!response.ok) throw new Error(`geoid: HTTP ${response.status}`);
      return geoidGridSchema.parse(await response.json());
    },
  });
  return query.data ?? null;
}

/**
 * Coordinates and terrain elevation of one point: under the mouse pointer;
 * on a touch screen, where the map was last tapped; otherwise the centre of
 * the screen. The small label says which.
 */
function Readout({ engine }: { engine: MapEngine }) {
  const { t } = useTranslation();
  const format = useFormatters();
  const { config, surface } = useMap();
  const view = useViewChange(engine);
  const coordinateFormat = useMapStore((state) => state.coordinateFormat);
  const setCoordinateFormat = useMapStore((state) => state.setCoordinateFormat);
  const geoid = useGeoid(config.terrain.available ? config.terrain.geoidUrl : undefined);

  /** Where the mouse is over the map, relative to the surface. */
  const [pointerAt, setPointerAt] = useState<{ x: number; y: number } | null>(null);
  /** What was under the last tap on a touch screen (`null`: sky). */
  const [tapped, setTapped] = useState<{ position: GroundPosition | null } | null>(null);

  useEffect(() => {
    if (surface === null) return;
    let frame = 0;
    let latest: { x: number; y: number } | null = null;
    let press: { id: number; x: number; y: number } | null = null;

    const local = (event: PointerEvent): { x: number; y: number } => {
      const box = surface.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    /** Only the map itself counts, not the controls drawn over it. */
    const onMap = (event: PointerEvent): boolean =>
      event.target instanceof HTMLCanvasElement && surface.contains(event.target);
    const publish = (): void => {
      if (frame !== 0) return;
      // At most one update per drawn frame, however fast the mouse reports.
      frame = requestAnimationFrame(() => {
        frame = 0;
        setPointerAt(latest);
      });
    };

    const onMove = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') return;
      latest = onMap(event) ? local(event) : null;
      publish();
    };
    const onLeave = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') return;
      latest = null;
      publish();
    };
    const onDown = (event: PointerEvent): void => {
      if (event.pointerType === 'mouse' || !onMap(event) || !event.isPrimary) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const onUp = (event: PointerEvent): void => {
      if (press?.id !== event.pointerId) return;
      const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
      press = null;
      // A tap, not the end of a drag or pinch.
      if (moved > 10) return;
      const at = local(event);
      setTapped({ position: engine.pick(at.x, at.y) });
    };

    surface.addEventListener('pointermove', onMove);
    surface.addEventListener('pointerleave', onLeave);
    surface.addEventListener('pointerdown', onDown);
    surface.addEventListener('pointerup', onUp);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      surface.removeEventListener('pointermove', onMove);
      surface.removeEventListener('pointerleave', onLeave);
      surface.removeEventListener('pointerdown', onDown);
      surface.removeEventListener('pointerup', onUp);
    };
  }, [engine, surface]);

  // Re-read whenever the pointer OR the map moves: a still pointer over a moving map points at new ground.
  const underPointer = useMemo(
    () => (pointerAt === null ? null : { position: engine.pick(pointerAt.x, pointerAt.y) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `view` is the "map moved" signal
    [engine, pointerAt, view],
  );

  const source: Source = underPointer !== null ? 'pointer' : tapped !== null ? 'tap' : 'center';
  const position =
    underPointer !== null
      ? underPointer.position
      : tapped !== null
        ? tapped.position
        : (view?.center ?? null);

  // The elevation shown is read from the most detailed terrain tile at that
  // point, not from what happens to be drawn: from far away the drawn terrain
  // is coarse and can be hundreds of metres off.
  const lon = position === null ? null : Number(position.lon.toFixed(5));
  const lat = position === null ? null : Number(position.lat.toFixed(5));
  const [sampled, setSampled] = useState<{
    lon: number;
    lat: number;
    height: number | null;
  } | null>(null);
  // Counts terrain loads. A point sampled before the terrain was there reads
  // "no elevation"; without this it would keep saying so until the point moved.
  const [terrainEpoch, setTerrainEpoch] = useState(0);
  useEffect(
    () =>
      engine.onEvent((event) => {
        if (event.kind === 'terrain_ready' || event.kind === 'terrain_error') {
          setTerrainEpoch((epoch) => epoch + 1);
        }
      }),
    [engine],
  );
  useEffect(() => {
    if (lon === null || lat === null) return;
    let cancelled = false;
    // Wait for the pointer to pause: one tile read per resting place, not per pixel crossed.
    const timer = window.setTimeout(() => {
      void engine.sampleElevation(lon, lat).then((height) => {
        if (!cancelled) setSampled({ lon, lat, height });
      });
    }, SAMPLE_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [engine, lon, lat, terrainEpoch]);

  const exact = sampled?.lon === lon && sampled.lat === lat ? sampled : null;
  // Close to the ground, and once every tile in view has arrived, the drawn
  // terrain is already the detailed one: no need to wait for the exact reading.
  // While tiles are still arriving the drawn surface can be a coarse stand-in
  // (over a coast it can sit a kilometre below the sea), so it is never shown.
  const stats = engine.getStats();
  const drawnIsDetailed =
    (view?.metersPerPixel ?? Number.POSITIVE_INFINITY) <= DETAILED_BELOW &&
    stats.tilesLoaded &&
    stats.terrainReady;
  const height =
    exact !== null ? exact.height : drawnIsDetailed ? (position?.height ?? null) : null;
  const reading = position !== null && exact === null && !drawnIsDetailed;
  const elevation = position === null ? null : elevationAt(geoid, { ...position, height });
  const nextFormat = coordinateFormat === 'dd' ? 'dms' : 'dd';

  return (
    <div
      role="group"
      aria-label={t('map.readout.label')}
      data-source={source}
      className="pointer-events-auto flex max-w-full flex-col rounded-lg border border-border bg-card/92 px-2.5 py-1.5 text-xs shadow-panel backdrop-blur-sm"
    >
      <span className="text-[0.6875rem] leading-4 text-muted-foreground">
        {t(`map.readout.${source}`)}
      </span>
      {position === null ? (
        <span className="leading-5 text-muted-foreground">{t('map.readout.sky')}</span>
      ) : (
        <>
          <button
            type="button"
            title={t(nextFormat === 'dms' ? 'map.readout.useDms' : 'map.readout.useDd')}
            aria-label={`${formatCoordinates(position, coordinateFormat)}. ${t(
              nextFormat === 'dms' ? 'map.readout.useDms' : 'map.readout.useDd',
            )}`}
            data-testid="map-coordinates"
            onClick={() => {
              setCoordinateFormat(nextFormat);
            }}
            className="-mx-1 rounded-sm px-1 text-start font-mono leading-5 tabular-nums underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {formatCoordinates(position, coordinateFormat)}
          </button>
          <span data-testid="map-elevation" className="leading-5 tabular-nums">
            {reading
              ? t('map.readout.reading')
              : elevation === null
                ? t('map.readout.noElevation')
                : t(
                    elevation.datum === 'sea_level'
                      ? 'map.readout.seaLevel'
                      : 'map.readout.ellipsoid',
                    {
                      value: format.number(roundElevation(elevation.meters)),
                    },
                  )}
          </span>
        </>
      )}
    </div>
  );
}

function PositionReadout() {
  const { engine } = useMap();
  return engine === null ? null : <Readout engine={engine} />;
}

export { PositionReadout };
