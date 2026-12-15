import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DirectionProvider } from '@/components/ui/direction';
import { Toaster } from '@/components/ui/toaster';
import { useApplyTheme } from '@/lib/use-theme';

/** Everything the component tree needs above the router: data cache, text direction, theme, toasts. */
function AppProviders({
  queryClient,
  children,
}: {
  queryClient: QueryClient;
  children: ReactNode;
}) {
  const { i18n } = useTranslation();
  useApplyTheme();

  return (
    <QueryClientProvider client={queryClient}>
      <DirectionProvider direction={i18n.dir(i18n.resolvedLanguage)}>
        {children}
        <Toaster />
      </DirectionProvider>
    </QueryClientProvider>
  );
}

export { AppProviders };
