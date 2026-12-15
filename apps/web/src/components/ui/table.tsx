import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * A table that scrolls sideways inside its own frame instead of widening the page.
 *
 * Below the `sm` breakpoint (phones) it is laid out as a list of cards instead:
 * the header row is hidden visually, each row becomes a wrapping flex box and
 * each page arranges its cells (flex items) with `max-sm:` utilities. The explicit ARIA
 * roles keep it a table for assistive technology, because `display` values
 * other than the table ones would otherwise drop the table semantics.
 */
function Table({ className, ...props }: ComponentProps<'table'>) {
  return (
    <div
      data-slot="table-container"
      className="w-full overflow-x-auto rounded-xl border border-border bg-card shadow-panel"
    >
      <table
        data-slot="table"
        role="table"
        className={cn('w-full caption-bottom border-collapse text-sm max-sm:block', className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return (
    <thead
      role="rowgroup"
      className={cn('border-b border-border bg-muted/50 max-sm:sr-only', className)}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: ComponentProps<'tbody'>) {
  return (
    <tbody
      role="rowgroup"
      className={cn('max-sm:block [&_tr:last-child]:border-b-0', className)}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr
      role="row"
      className={cn(
        'border-b border-border transition-colors hover:bg-muted/40',
        'max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-2 max-sm:px-4 max-sm:py-3.5',
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      role="columnheader"
      scope="col"
      className={cn(
        'eyebrow h-10 px-3 text-start align-middle whitespace-nowrap text-muted-foreground sm:px-4',
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td role="cell" className={cn('align-middle sm:px-4 sm:py-3', className)} {...props} />;
}

export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow };
