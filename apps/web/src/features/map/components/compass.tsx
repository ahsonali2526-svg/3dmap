import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MapEngine } from '@/engine';
import { cn } from '@/lib/utils';
import { useViewChange } from '../map-context';

/** Pointer travel, in pixels, before a press counts as a drag. */
const DRAG_THRESHOLD = 4;
/** Degrees of turn per pixel dragged sideways, and of tilt per pixel dragged up or down. */
const TURN_PER_PIXEL = 0.6;
const TILT_PER_PIXEL = 0.4;
const KEY_TURN = 15;
const KEY_TILT = 10;

/**
 * Shows which way is north. Press: face north. Drag sideways: turn. Drag up
 * or down: tilt. Arrow keys do the same in steps.
 *
 * Left and right mean the same thing in Urdu as in English here (they turn
 * the map, they do not follow the reading direction), so nothing is mirrored.
 */
function Compass({ engine, className }: { engine: MapEngine; className?: string }) {
  const { t } = useTranslation();
  const drag = useRef<{ id: number; x: number; y: number; travelled: number } | null>(null);
  const view = useViewChange(engine);
  const exact = view?.view.heading ?? 0;
  const heading = Math.round(exact) % 360;

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, travelled: 0 };
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>): void => {
    const state = drag.current;
    if (state?.id !== event.pointerId) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    state.x = event.clientX;
    state.y = event.clientY;
    const wasDragging = state.travelled > DRAG_THRESHOLD;
    state.travelled += Math.abs(dx) + Math.abs(dy);
    if (state.travelled <= DRAG_THRESHOLD) return;
    // The first movement past the threshold is not applied: it would jump.
    if (wasDragging) engine.orbitBy(dx * TURN_PER_PIXEL, dy * TILT_PER_PIXEL);
  };

  const onPointerEnd = (event: PointerEvent<HTMLButtonElement>): void => {
    const state = drag.current;
    if (state?.id !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (event.type === 'pointerup' && state.travelled <= DRAG_THRESHOLD) engine.rotateTo(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const step: Record<string, [number, number]> = {
      ArrowLeft: [-KEY_TURN, 0],
      ArrowRight: [KEY_TURN, 0],
      ArrowUp: [0, KEY_TILT],
      ArrowDown: [0, -KEY_TILT],
    };
    const delta = step[event.key];
    if (delta !== undefined) {
      event.preventDefault();
      engine.orbitBy(delta[0], delta[1]);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      engine.rotateTo(0);
    }
  };

  return (
    <button
      type="button"
      aria-label={t('map.controls.compass', { degrees: heading })}
      title={t('map.controls.compass', { degrees: heading })}
      data-heading={heading}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
      className={cn(
        'pointer-events-auto inline-flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-full border border-border bg-card/92 shadow-panel backdrop-blur-sm select-none active:cursor-grabbing',
        'hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        className,
      )}
    >
      <svg viewBox="0 0 44 44" aria-hidden="true" className="size-full">
        <g transform={`rotate(${(-exact).toFixed(2)} 22 22)`}>
          <path d="M22 6.5 26.2 22h-8.4z" className="fill-marker" />
          <path d="M22 37.5 17.8 22h8.4z" className="fill-muted-foreground/55" />
          <circle
            cx="22"
            cy="22"
            r="2"
            className="fill-card stroke-foreground/70"
            strokeWidth="1"
          />
          <text
            x="22"
            y="5.2"
            textAnchor="middle"
            dominantBaseline="middle"
            className="fill-foreground font-sans text-[6.5px] font-bold"
          >
            {t('map.controls.north')}
          </text>
        </g>
      </svg>
    </button>
  );
}

export { Compass };
