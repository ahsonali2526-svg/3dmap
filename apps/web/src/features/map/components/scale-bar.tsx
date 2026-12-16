import { useTranslation } from 'react-i18next';
import { useFormatters } from '@/i18n/format';
import { computeScaleBar } from '../lib/scale-bar';
import { useMap, useViewChange } from '../map-context';

/** The widest the bar is drawn, in CSS pixels. */
const MAX_WIDTH = 120;

/**
 * Metric scale bar for the centre of the screen. In a tilted view the scale
 * changes from the bottom of the screen to the top; the centre is the one
 * place it is stated for. Hidden when the centre of the screen shows sky.
 */
function ScaleBar() {
  const { t } = useTranslation();
  const format = useFormatters();
  const { engine } = useMap();
  const view = useViewChange(engine);
  const bar = computeScaleBar(view?.metersPerPixel ?? null, MAX_WIDTH);
  if (bar === null) return null;

  // Below 1 m the value is a decimal; the whole-number formatter would print 0.
  const value = bar.value >= 1 ? format.number(bar.value) : String(bar.value);
  const length = t(`map.scale.${bar.unit}`, { value });

  return (
    <div
      role="img"
      aria-label={t('map.scale.label', { length })}
      data-meters={bar.meters}
      className="pointer-events-none flex flex-col items-start gap-0.5"
    >
      <span className="rounded-sm bg-card/85 px-1 text-xs leading-4 font-medium text-foreground tabular-nums backdrop-blur-sm">
        {length}
      </span>
      <span
        aria-hidden="true"
        style={{ inlineSize: `${bar.widthPx.toFixed(1)}px` }}
        className="block h-1.5 rounded-b-sm border-x-2 border-b-2 border-foreground bg-card/60 shadow-[0_0_0_1px_var(--card)]"
      />
    </div>
  );
}

export { ScaleBar, MAX_WIDTH as SCALE_BAR_MAX_WIDTH };
