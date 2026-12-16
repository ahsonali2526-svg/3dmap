import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EngineStats, MapEngine } from '@/engine';

/**
 * Developer read-out of how the engine is doing. Hidden unless switched on
 * with Shift+D or `?debug=1`. The figures are technical terms and are not
 * translated.
 */
function DebugOverlay({ engine }: { engine: MapEngine }) {
  const { t } = useTranslation();
  const [stats, setStats] = useState<EngineStats>(() => engine.getStats());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setStats(engine.getStats());
    }, 500);
    return () => {
      window.clearInterval(timer);
    };
  }, [engine]);

  const view = engine.getView();
  const rows: [string, string][] = [
    // The engine draws on demand: 0 at rest means "nothing changed", not "stuck".
    ['frames/s', String(stats.framesLastSecond)],
    ['frame ms', stats.frameIntervalMs === null ? 'idle' : stats.frameIntervalMs.toFixed(1)],
    ['tiles', stats.tilesLoaded ? 'loaded' : `${stats.tilesQueued} queued`],
    ['motion', stats.moving ? 'moving' : 'still'],
    ['terrain', stats.terrainReady ? 'mesh' : 'ellipsoid'],
    ['imagery', String(stats.imageryLayers)],
    ['quality', stats.quality],
    ['canvas', `${stats.canvasWidth}x${stats.canvasHeight} @${stats.pixelRatio.toFixed(2)}`],
    [
      'camera',
      `${view.height.toFixed(0)} m, h ${view.heading.toFixed(1)}, p ${view.pitch.toFixed(1)}`,
    ],
    ['gpu', stats.renderer ?? 'hidden by browser'],
  ];

  return (
    <aside
      aria-label={t('map.debug.title')}
      data-testid="map-debug"
      className="pointer-events-none max-w-[min(22rem,calc(100vw-5rem))] rounded-md border border-border bg-card/92 p-2 font-mono text-[0.6875rem] leading-4 text-foreground shadow-panel"
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-3">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd data-stat={name} className="min-w-0 break-words">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p dir="auto" className="mt-1 font-sans text-muted-foreground">
        {t('map.debug.hint')}
      </p>
    </aside>
  );
}

export { DebugOverlay };
