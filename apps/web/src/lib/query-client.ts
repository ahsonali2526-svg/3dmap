import { QueryClient } from '@tanstack/react-query';
import { isApiRequestError } from './api-client';

/** Errors a retry cannot fix: the server understood and said no. */
function isFinalError(error: unknown): boolean {
  return isApiRequestError(error) && error.status >= 400 && error.status < 500;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        retry: (failureCount, error) => !isFinalError(error) && failureCount < 2,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
