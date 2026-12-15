import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface StatusScreenProps {
  /** Short code shown above the title, e.g. "404". */
  code?: string;
  title: string;
  body: string;
  children?: ReactNode;
  className?: string;
}

/** Centred message for "not found", "no access" and failure states. */
function StatusScreen({ code, title, body, children, className }: StatusScreenProps) {
  return (
    <div
      className={cn(
        'bg-graticule grid h-full min-h-[24rem] place-items-center overflow-y-auto p-4',
        className,
      )}
    >
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-panel sm:p-8">
        {code !== undefined && <p className="eyebrow font-mono text-marker">{code}</p>}
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-balance">
          {title}
        </h1>
        <p className="mt-3 leading-relaxed text-pretty text-muted-foreground">{body}</p>
        {children !== undefined && (
          <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>
        )}
      </div>
    </div>
  );
}

export { StatusScreen };
