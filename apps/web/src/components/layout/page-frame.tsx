import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface PageFrameProps {
  title: string;
  description?: string;
  /** Buttons shown beside the title (e.g. "Add user"). */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Standard frame for a content page: a heading block and a width-limited body.
 * On arrival the heading receives focus, so keyboard and screen-reader users
 * land on the new page instead of staying on the link they activated.
 */
function PageFrame({ title, description, actions, children, className }: PageFrameProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="h-full overflow-y-auto">
      <div
        className={cn(
          'mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10',
          'pb-[max(1.5rem,env(safe-area-inset-bottom))]',
          className,
        )}
      >
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-2">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="font-display text-2xl font-semibold tracking-tight outline-none sm:text-3xl"
            >
              {title}
            </h1>
            {description !== undefined && (
              <p className="max-w-2xl leading-relaxed text-pretty text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          {actions !== undefined && <div className="flex shrink-0 gap-2">{actions}</div>}
        </header>
        {children}
      </div>
    </div>
  );
}

export { PageFrame };
