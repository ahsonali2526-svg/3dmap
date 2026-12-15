import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Placeholder block shown while content loads. Decorative: hide it from assistive tech. */
function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('animate-pulse rounded-md bg-muted', className)}
      {...props}
    />
  );
}

export { Skeleton };
