import {
  PROVIDERS_STATUS_PATH,
  providersStatusResponseSchema,
} from '@pk3d/shared/contracts/providers';
import { FEATURE_ENV_VARS, type FeatureStatus } from '@pk3d/shared/features';
import { useQuery } from '@tanstack/react-query';
import { CircleCheckIcon, KeyRoundIcon, LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageFrame } from '@/components/layout/page-frame';
import { QueryError } from '@/components/layout/query-error';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { apiRequest } from '@/lib/api-client';

function useProviderStatus() {
  return useQuery({
    queryKey: ['providers', 'status'],
    queryFn: ({ signal }) =>
      apiRequest(PROVIDERS_STATUS_PATH, { schema: providersStatusResponseSchema, signal }),
  });
}

function ProviderCard({ status }: { status: FeatureStatus }) {
  const { t } = useTranslation();
  const envVars = FEATURE_ENV_VARS[status.id];

  return (
    <li
      data-enabled={status.enabled}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5 shadow-panel"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <h2 className="font-display text-base leading-snug font-semibold">
          {t(`features.${status.id}.name`)}
        </h2>
        {status.enabled ? (
          <Badge variant="success">
            <CircleCheckIcon aria-hidden="true" />
            {t('keys.enabled')}
          </Badge>
        ) : (
          <Badge variant="marker">
            <KeyRoundIcon aria-hidden="true" />
            {t('keys.addKey')}
          </Badge>
        )}
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t(`features.${status.id}.description`)}
      </p>
      <div className="mt-auto border-t border-border pt-3 text-sm">
        {status.reason === null ? (
          <p className="leading-relaxed text-muted-foreground">{t('keys.enabledNote')}</p>
        ) : (
          <>
            <p className="leading-relaxed">{t(`keys.reasons.${status.reason}`)}</p>
            <p className="mt-2 text-muted-foreground">{t('keys.setOnServer')}</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {envVars.map((name) => (
                <li key={name}>
                  <code className="inline-block rounded-sm border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">
                    {name}
                  </code>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </li>
  );
}

function LoadingCards() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t('common.loading')} className="grid gap-4 sm:grid-cols-2">
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="h-44 rounded-xl" />
      ))}
    </div>
  );
}

/**
 * Shows which key-gated services are switched on. Read-only by design: keys
 * live in the server's environment and never reach the browser.
 */
function KeysPage() {
  const { t } = useTranslation();
  const status = useProviderStatus();

  return (
    <PageFrame title={t('keys.title')} description={t('keys.description')}>
      <Alert variant="info" role="note">
        <LockIcon aria-hidden="true" />
        <AlertTitle>{t('keys.readOnlyTitle')}</AlertTitle>
        <AlertDescription>{t('keys.readOnlyBody')}</AlertDescription>
      </Alert>

      {status.isPending ? (
        <LoadingCards />
      ) : status.isError ? (
        <QueryError
          title={t('keys.loadError')}
          error={status.error}
          retrying={status.isFetching}
          onRetry={() => void status.refetch()}
        />
      ) : (
        <ul aria-label={t('keys.listLabel')} className="grid gap-4 sm:grid-cols-2">
          {status.data.providers.map((item) => (
            <ProviderCard key={item.id} status={item} />
          ))}
        </ul>
      )}
    </PageFrame>
  );
}

export { KeysPage };
