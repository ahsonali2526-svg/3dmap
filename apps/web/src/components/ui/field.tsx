import { CircleAlertIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

/** Props to spread on the form control so it is tied to its label, hint and error. */
export interface FieldControlProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

interface FieldProps {
  label: string;
  /** Extra guidance shown under the label. */
  hint?: string | undefined;
  /** Validation message (already translated). Absent or empty means valid. */
  error?: string | undefined;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}

/**
 * Label + control + hint + error, wired for assistive technology: the control
 * is described by the hint and the error, and marked invalid while an error shows.
 */
function Field({ label, hint, error, className, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const hasError = error !== undefined && error !== '';
  const describedBy = [hint === undefined ? null : hintId, hasError ? errorId : null]
    .filter((value) => value !== null)
    .join(' ');

  return (
    <div data-slot="field" className={cn('grid gap-2', className)}>
      <Label htmlFor={id}>{label}</Label>
      {hint !== undefined && (
        <p id={hintId} className="-mt-0.5 text-sm leading-relaxed text-muted-foreground">
          {hint}
        </p>
      )}
      {children({
        id,
        'aria-invalid': hasError,
        'aria-describedby': describedBy === '' ? undefined : describedBy,
      })}
      {hasError && (
        <p id={errorId} className="flex items-start gap-1.5 text-sm leading-snug text-destructive">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export { Field };
