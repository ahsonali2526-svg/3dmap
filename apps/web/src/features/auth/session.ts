import { ME_PATH, meResponseSchema, type SessionUser } from '@pk3d/shared/contracts/me';
import { can, type Permission } from '@pk3d/shared/permissions';
import { queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { apiRequest, isApiRequestError } from '@/lib/api-client';

export const SESSION_QUERY_KEY = ['me'] as const;

/** The signed-in user, or `null` when there is no session (the API answers 401). */
async function fetchSessionUser(signal: AbortSignal): Promise<SessionUser | null> {
  try {
    const { user } = await apiRequest(ME_PATH, { schema: meResponseSchema, signal });
    return user;
  } catch (error) {
    if (isApiRequestError(error) && error.status === 401) return null;
    throw error;
  }
}

export const sessionQueryOptions = queryOptions({
  queryKey: SESSION_QUERY_KEY,
  queryFn: ({ signal }) => fetchSessionUser(signal),
  staleTime: 60_000,
});

export function useSessionQuery() {
  return useQuery(sessionQueryOptions);
}

/** The signed-in user if the session has loaded and exists, otherwise `null`. */
export function useSessionUser(): SessionUser | null {
  return useSessionQuery().data ?? null;
}

/** Whether the signed-in user holds `permission` (false while loading or signed out). */
export function useCan(permission: Permission): boolean {
  return can(useSessionUser()?.role, permission);
}

/** Forget everything fetched for the previous user and mark the session as signed out. */
export function clearSession(queryClient: QueryClient): void {
  queryClient.clear();
  queryClient.setQueryData(SESSION_QUERY_KEY, null);
}
