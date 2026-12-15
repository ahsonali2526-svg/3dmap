import type { AdminUser, UpdateUserRequest } from '@pk3d/shared/contracts/admin-users';
import { can } from '@pk3d/shared/permissions';
import { isRole, ROLES } from '@pk3d/shared/roles';
import { useTranslation } from 'react-i18next';
import { PageFrame } from '@/components/layout/page-frame';
import { QueryError } from '@/components/layout/query-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useSessionUser } from '@/features/auth/session';
import { useFormatters } from '@/i18n/format';
import { errorCodeOf } from '@/lib/api-client';
import { toast } from '@/stores/toasts';
import { CreateUserDialog } from './create-user-dialog';
import { useUpdateUser, useUsersQuery } from './users-api';

interface UserRowProps {
  user: AdminUser;
  isSelf: boolean;
  canSetRole: boolean;
  canDisable: boolean;
}

function UserRow({ user, isSelf, canSetRole, canDisable }: UserRowProps) {
  const { t } = useTranslation();
  const format = useFormatters();
  const updateUser = useUpdateUser();
  const busy = updateUser.isPending;

  function save(changes: UpdateUserRequest, successTitle: string): void {
    updateUser.mutate(
      { id: user.id, changes },
      {
        onSuccess: () => {
          toast({ variant: 'success', title: successTitle });
        },
        onError: (error) => {
          toast({
            variant: 'error',
            title: t('users.toast.updateFailed'),
            description: t(`errors.${errorCodeOf(error)}`),
          });
        },
      },
    );
  }

  return (
    <TableRow aria-busy={busy}>
      <TableCell className="max-w-56">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{user.name}</span>
          {isSelf && <Badge variant="outline">{t('users.you')}</Badge>}
        </div>
        <div className="truncate text-start font-mono text-xs text-muted-foreground">
          {user.email}
        </div>
      </TableCell>
      <TableCell>
        {canSetRole && !isSelf ? (
          <NativeSelect
            aria-label={t('users.roleFor', { name: user.name })}
            className="min-w-36"
            value={user.role}
            disabled={busy}
            onChange={(event) => {
              const role = event.target.value;
              if (!isRole(role) || role === user.role) return;
              save(
                { role },
                t('users.toast.roleChanged', { name: user.name, role: t(`roles.${role}`) }),
              );
            }}
          >
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {t(`roles.${role}`)}
              </option>
            ))}
          </NativeSelect>
        ) : (
          t(`roles.${user.role}`)
        )}
      </TableCell>
      <TableCell>
        {user.disabled ? (
          <Badge variant="destructive">{t('users.status.disabled')}</Badge>
        ) : (
          <Badge variant="success">{t('users.status.active')}</Badge>
        )}
      </TableCell>
      <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
        {format.date(user.createdAt)}
      </TableCell>
      <TableCell className="text-end">
        {canDisable && !isSelf && (
          <Button
            variant={user.disabled ? 'secondary' : 'outline'}
            size="sm"
            disabled={busy}
            aria-label={t(user.disabled ? 'users.enableNamed' : 'users.disableNamed', {
              name: user.name,
            })}
            onClick={() => {
              save(
                { disabled: !user.disabled },
                t(user.disabled ? 'users.toast.enabled' : 'users.toast.disabled', {
                  name: user.name,
                }),
              );
            }}
          >
            {user.disabled ? t('users.enable') : t('users.disable')}
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

function UsersPage() {
  const { t } = useTranslation();
  const me = useSessionUser();
  const users = useUsersQuery();
  const canCreate = can(me?.role, 'user:create');
  const canSetRole = can(me?.role, 'user:set-role');
  const canDisable = can(me?.role, 'user:ban');

  return (
    <PageFrame
      title={t('users.title')}
      description={t('users.description')}
      actions={canCreate ? <CreateUserDialog /> : undefined}
    >
      {users.isPending ? (
        <div role="status" aria-label={t('common.loading')} className="grid gap-2">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-14" />
          ))}
        </div>
      ) : users.isError ? (
        <QueryError
          title={t('users.loadError')}
          error={users.error}
          retrying={users.isFetching}
          onRetry={() => void users.refetch()}
        />
      ) : users.data.users.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">
          {t('users.empty')}
        </p>
      ) : (
        <>
          <Table>
            <caption className="sr-only">{t('users.tableCaption')}</caption>
            <TableHeader>
              <tr>
                <TableHead>{t('users.columns.name')}</TableHead>
                <TableHead>{t('users.columns.role')}</TableHead>
                <TableHead>{t('users.columns.status')}</TableHead>
                <TableHead className="hidden md:table-cell">{t('users.columns.created')}</TableHead>
                <TableHead className="text-end">{t('users.columns.actions')}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {users.data.users.map((user) => (
                <UserRow
                  key={user.id}
                  user={user}
                  isSelf={user.id === me?.id}
                  canSetRole={canSetRole}
                  canDisable={canDisable}
                />
              ))}
            </TableBody>
          </Table>
          <p className="text-sm text-muted-foreground">{t('users.ownAccountNote')}</p>
        </>
      )}
    </PageFrame>
  );
}

export { UsersPage };
