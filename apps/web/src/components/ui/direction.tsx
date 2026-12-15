import { Direction } from 'radix-ui';
import type { ComponentProps } from 'react';

/**
 * Tells every Radix primitive below it which way the text runs, so menus,
 * selects and sliders mirror correctly. Pair it with `<html dir>`.
 */
function DirectionProvider({
  direction,
  children,
}: {
  direction: ComponentProps<typeof Direction.DirectionProvider>['dir'];
  children: ComponentProps<typeof Direction.DirectionProvider>['children'];
}) {
  return <Direction.DirectionProvider dir={direction}>{children}</Direction.DirectionProvider>;
}

const useDirection = Direction.useDirection;

export { DirectionProvider, useDirection };
