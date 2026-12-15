import {
  ADMIN_USERS_PATH,
  adminUserListResponseSchema,
  adminUserPath,
  adminUserResponseSchema,
  type AdminUser,
  type AdminUserListResponse,
  type CreateUserRequest,
  type UpdateUserRequest,
} from '@pk3d/shared/contracts/admin-users';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api-client';

const USERS_QUERY_KEY = ['admin', 'users'] as const;
const AUDIT_QUERY_KEY = ['admin', 'audit'] as const;

export function useUsersQuery() {
  return useQuery({
    queryKey: USERS_QUERY_KEY,
    queryFn: ({ signal }) =>
      apiRequest(ADMIN_USERS_PATH, { schema: adminUserListResponseSchema, signal }),
  });
}

/** Put a saved user into the cached list without waiting for a refetch. */
function upsert(list: AdminUserListResponse | undefined, user: AdminUser) {
  if (list === undefined) return list;
  const exists = list.users.some((candidate) => candidate.id === user.id);
  return exists
    ? {
        ...list,
        users: list.users.map((candidate) => (candidate.id === user.id ? user : candidate)),
      }
    : { users: [...list.users, user], total: list.total + 1 };
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateUserRequest) =>
      apiRequest(ADMIN_USERS_PATH, { method: 'POST', body, schema: adminUserResponseSchema }),
    onSuccess: ({ user }) => {
      queryClient.setQueryData<AdminUserListResponse>(USERS_QUERY_KEY, (list) =>
        upsert(list, user),
      );
      void queryClient.invalidateQueries({ queryKey: USERS_QUERY_KEY });
      // Each change writes an audit entry.
      void queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateUserRequest }) =>
      apiRequest(adminUserPath(id), {
        method: 'PATCH',
        body: changes,
        schema: adminUserResponseSchema,
      }),
    onSuccess: ({ user }) => {
      queryClient.setQueryData<AdminUserListResponse>(USERS_QUERY_KEY, (list) =>
        upsert(list, user),
      );
      void queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}
