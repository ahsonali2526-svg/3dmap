import { CircleAlertIcon, RotateCwIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { errorCodeOf } from '@/lib/api-client';

interface QueryErrorProps {
  /** What failed, already translated (e.g. "The user list could not be loaded."). */
  title: string;
  error: unknown;
  onRetry: () => void;
  retrying?: boolean;
}

/** Announced error block for a failed query, with the reason and a retry button. */
function QueryError({ title, error, onRetry, retrying = false }: QueryErrorProps) {
  const { t } = useTranslation();
  return (
    <Alert variant="destructive" role="alert">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{t(`errors.${errorCodeOf(error)}`)}</p>
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={onRetry}
          disabled={retrying}
          aria-busy={retrying}
        >
          <RotateCwIcon aria-hidden="true" className={retrying ? 'animate-spin' : undefined} />
          {t('common.retry')}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export { QueryError };
