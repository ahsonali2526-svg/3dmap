import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * A square button that floats over the map. 44 px, the smallest size that is
 * comfortable for a finger, with an opaque enough backing to read on any basemap.
 */
function ControlButton({ className, type, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type={type ?? 'button'}
      className={cn(
        'pointer-events-auto inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-card/92 text-foreground shadow-panel backdrop-blur-sm transition-colors select-none',
        'hover:bg-muted active:bg-muted/80 aria-pressed:bg-accent aria-pressed:text-accent-foreground',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        'disabled:pointer-events-none disabled:opacity-50',
        '[&_svg]:pointer-events-none [&_svg]:size-5 [&_svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}

export { ControlButton };
