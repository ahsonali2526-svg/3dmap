import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { StatusScreen } from '@/components/layout/status-screen';
import { Button } from '@/components/ui/button';

function NotFoundPage({ fullScreen = false }: { fullScreen?: boolean }) {
  const { t } = useTranslation();
  return (
    <StatusScreen
      className={fullScreen ? 'h-dvh bg-background' : undefined}
      code={t('notFound.code')}
      title={t('notFound.title')}
      body={t('notFound.body')}
    >
      <Button asChild>
        <Link to="/">{t('notFound.home')}</Link>
      </Button>
    </StatusScreen>
  );
}

export { NotFoundPage };
