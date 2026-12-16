import { Slider as SliderPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * A single-thumb slider. In Urdu it mirrors itself through the
 * app's DirectionProvider. The thumb is 28 px across inside a 44 px tall hit
 * area so it can be dragged with a finger; give it a name with `thumbLabel`.
 */
function Slider({
  className,
  thumbLabel,
  thumbValueText,
  ...props
}: ComponentProps<typeof SliderPrimitive.Root> & {
  thumbLabel: string;
  /** What a screen reader says for the current value, e.g. "2.5 times". */
  thumbValueText?: string;
}) {
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        'relative flex h-11 w-full touch-none items-center select-none data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-muted">
        <SliderPrimitive.Range className="absolute h-full bg-primary" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={thumbLabel}
        aria-valuetext={thumbValueText}
        className="block size-7 rounded-full border-2 border-primary bg-card shadow-panel transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-110"
      />
    </SliderPrimitive.Root>
  );
}

export { Slider };
