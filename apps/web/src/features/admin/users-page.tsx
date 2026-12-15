import type { AdminUser } from '@pk3d/shared/contracts/admin-users';
import { can } from '@pk3d/shared/permissions';
import { isRole, ROLES } from '@pk3d/shared/roles';
import { SearchIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PageFrame } from '@/components/layout/page-frame';
import { QueryError } from '@/components/layout/query-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { USERS_PAGE_SIZE, useUpdateUser, useUsersQuery, type UserChange } from './users-api';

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

  function save(change: UserChange, successTitle: string): void {
    updateUser.mutate(
      { id: user.id, change },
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
      <TableCell className="max-sm:min-w-0 max-sm:basis-full sm:max-w-56 lg:max-w-96">
        <div className="flex items-center gap-2">
          <span dir="auto" className="truncate font-medium">
            {user.name}
          </span>
          {isSelf && <Badge variant="outline">{t('users.you')}</Badge>}
        </div>
        <div className="truncate text-start font-mono text-xs text-muted-foreground rtl:text-end">
          {user.email}
        </div>
      </TableCell>
      <TableCell className="max-sm:min-w-0 max-sm:flex-1">
        {canSetRole && !isSelf ? (
          <NativeSelect
            aria-label={t('users.roleFor', { name: user.name })}
            className="min-w-28 sm:min-w-36"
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

const SEARCH_DEBOUNCE_MS = 300;

function UsersPage() {
  const { t } = useTranslation();
  const format = useFormatters();
  const me = useSessionUser();
  const searchId = useId();
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const users = useUsersQuery({ page, search });
  const canCreate = can(me?.role, 'user:create');
  const canSetRole = can(me?.role, 'user:set-role');
  const canDisable = can(me?.role, 'user:ban');

  // The request follows the typing after a short pause, back on the first page.
  useEffect(() => {
    const next = searchText.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [searchText, search]);

  const total = users.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / USERS_PAGE_SIZE));
  // The page in view can vanish (accounts were filtered away, or the list
  // shrank): step back to the last page that exists. Adjusted while rendering,
  // which React re-runs at once, rather than in an effect.
  if (users.data !== undefined && !users.isPlaceholderData && page > pageCount) {
    setPage(pageCount);
  }

  const shown = users.data?.items.length ?? 0;
  const first = shown === 0 ? 0 : ((users.data?.page ?? 1) - 1) * USERS_PAGE_SIZE + 1;
  const last = first === 0 ? 0 : first + shown - 1;
  const updating = users.isFetching && users.isPlaceholderData;

  return (
    <PageFrame
      title={t('users.title')}
      description={t('users.description')}
      actions={canCreate ? <CreateUserDialog /> : undefined}
    >
      <search className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="relative w-full sm:max-w-xs">
          <label htmlFor={searchId} className="sr-only">
            {t('users.search.label')}
          </label>
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground"
          />
          <Input
            id={searchId}
            type="search"
            dir="auto"
            autoComplete="off"
            spellCheck={false}
            maxLength={120}
            className="ps-9"
            placeholder={t('users.search.placeholder')}
            value={searchText}
            onChange={(event) => {
              setSearchText(event.target.value);
            }}
          />
        </div>
        {/* Announced when it changes, so a search result is not silent. */}
        <p role="status" className="text-sm text-muted-foreground">
          {users.data === undefined
            ? ''
            : total === 0
              ? ''
              : t('users.range', {
                  first: format.number(first),
                  last: format.number(last),
                  total: format.number(total),
                })}
        </p>
      </search>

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
      ) : users.data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">
          {search === '' ? t('users.empty') : t('users.search.noMatch', { search })}
        </p>
      ) : (
        <>
          <Table aria-busy={updating} className={updating ? 'opacity-60' : undefined}>
            <caption className="sr-only">{t('users.tableCaption')}</caption>
            <TableHeader>
              <tr role="row">
                <TableHead>{t('users.columns.name')}</TableHead>
                <TableHead>{t('users.columns.role')}</TableHead>
                <TableHead>{t('users.columns.status')}</TableHead>
                <TableHead className="hidden md:table-cell">{t('users.columns.created')}</TableHead>
                <TableHead className="text-end">{t('users.columns.actions')}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {users.data.items.map((user) => (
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

          {pageCount > 1 && (
            <nav
              aria-label={t('users.pagination.label')}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <Button
                variant="secondary"
                disabled={page <= 1 || updating}
                onClick={() => {
                  setPage((current) => Math.max(1, current - 1));
                }}
              >
                {t('users.pagination.previous')}
              </Button>
              <p className="text-sm text-muted-foreground">
                {t('users.pagination.position', {
                  page: format.number(Math.min(page, pageCount)),
                  pages: format.number(pageCount),
                })}
              </p>
              <Button
                variant="secondary"
                disabled={page >= pageCount || updating}
                onClick={() => {
                  setPage((current) => Math.min(pageCount, current + 1));
                }}
              >
                {t('users.pagination.next')}
              </Button>
            </nav>
          )}
          <p className="text-sm text-muted-foreground">{t('users.ownAccountNote')}</p>
        </>
      )}
    </PageFrame>
  );
}

export { UsersPage };
