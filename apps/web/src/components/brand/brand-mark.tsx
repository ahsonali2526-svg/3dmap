import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * Product mark: three stacked map sheets seen from above at an angle, with a
 * survey marker on the top sheet. Decorative; pair it with the product name.
 */
function BrandMark({ className, ...props }: ComponentProps<'svg'>) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('size-8 shrink-0', className)}
      {...props}
    >
      <path
        d="M16 19.5 4.5 25 16 30.5 27.5 25 16 19.5Z"
        className="fill-primary/25 stroke-primary/50"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M16 13 4.5 18.5 16 24l11.5-5.5L16 13Z"
        className="fill-primary/45 stroke-primary/70"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M16 6.5 4.5 12 16 17.5 27.5 12 16 6.5Z"
        className="fill-primary stroke-primary"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path d="M16 1.5v10" className="stroke-marker" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="16" cy="12" r="1.9" className="fill-marker" />
    </svg>
  );
}

export { BrandMark };
