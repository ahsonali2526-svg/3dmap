import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { isRouteErrorResponse, useRouteError } from 'react-router';
import { StatusScreen } from '@/components/layout/status-screen';
import { Button } from '@/components/ui/button';
import { reportError } from '@/lib/sentry';
import { NotFoundPage } from './not-found-page';

/** Shown when a route throws while rendering. The error is reported if monitoring is on. */
function RouteError() {
  const { t } = useTranslation();
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;

  useEffect(() => {
    if (notFound) return;
    console.error(error);
    reportError(error);
  }, [error, notFound]);

  if (notFound) return <NotFoundPage fullScreen />;

  return (
    <StatusScreen
      className="h-dvh bg-background"
      title={t('routeError.title')}
      body={t('routeError.body')}
    >
      <Button
        onClick={() => {
          window.location.reload();
        }}
      >
        {t('routeError.reload')}
      </Button>
    </StatusScreen>
  );
}

export { RouteError };
