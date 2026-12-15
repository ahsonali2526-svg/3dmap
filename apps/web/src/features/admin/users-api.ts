import {
  ADMIN_USERS_PATH,
  adminUserDisabledPath,
  adminUserListResponseSchema,
  adminUserResponseSchema,
  adminUserRolePath,
  type AdminUser,
  type AdminUserListResponse,
  type CreateUserRequest,
} from '@pk3d/shared/contracts/admin-users';
import type { Role } from '@pk3d/shared/roles';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api-client';

const USERS_QUERY_KEY = ['admin', 'users'] as const;
const AUDIT_QUERY_KEY = ['admin', 'audit'] as const;

/** Accounts shown per page of the Users list. */
export const USERS_PAGE_SIZE = 25;

export interface UsersListParams {
  /** 1-based. */
  page: number;
  /** Part of a name or email address; empty for everyone. */
  search: string;
}

/**
 * One page of accounts, newest first. While the next page (or a new search)
 * loads, the previous result stays on screen (`isPlaceholderData`).
 */
export function useUsersQuery({ page, search }: UsersListParams) {
  return useQuery({
    queryKey: [...USERS_QUERY_KEY, { page, search }] as const,
    queryFn: ({ signal }) =>
      apiRequest(ADMIN_USERS_PATH, {
        schema: adminUserListResponseSchema,
        query: { page, pageSize: USERS_PAGE_SIZE, search: search === '' ? undefined : search },
        signal,
      }),
    placeholderData: keepPreviousData,
  });
}

/** Replace a saved user in a cached page without waiting for a refetch. */
function replaceIn(list: AdminUserListResponse | undefined, user: AdminUser) {
  if (list === undefined) return list;
  return {
    ...list,
    items: list.items.map((candidate) => (candidate.id === user.id ? user : candidate)),
  };
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateUserRequest) =>
      apiRequest(ADMIN_USERS_PATH, { method: 'POST', body, schema: adminUserResponseSchema }),
    onSuccess: () => {
      // Where the new account lands depends on the page and search in view: refetch.
      void queryClient.invalidateQueries({ queryKey: USERS_QUERY_KEY });
      // Each change writes an audit entry.
      void queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}

/** One change to an account. The API has one endpoint per kind of change. */
export type UserChange = { role: Role } | { disabled: boolean };

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, change }: { id: string; change: UserChange }) =>
      'role' in change
        ? apiRequest(adminUserRolePath(id), {
            method: 'PATCH',
            body: { role: change.role },
            schema: adminUserResponseSchema,
          })
        : apiRequest(adminUserDisabledPath(id, change.disabled), {
            method: 'POST',
            schema: adminUserResponseSchema,
          }),
    onSuccess: ({ user }) => {
      // Every cached page and search that holds this account.
      queryClient.setQueriesData<AdminUserListResponse>({ queryKey: USERS_QUERY_KEY }, (list) =>
        replaceIn(list, user),
      );
      void queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}
