import {
  ADMIN_AUDIT_PATH,
  AUDIT_PAGE_SIZE_DEFAULT,
  auditPageSchema,
  type AuditEntry,
} from '@pk3d/shared/contracts/audit';
import { useInfiniteQuery } from '@tanstack/react-query';
import { LoaderCircleIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PageFrame } from '@/components/layout/page-frame';
import { QueryError } from '@/components/layout/query-error';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFormatters } from '@/i18n/format';
import { apiRequest } from '@/lib/api-client';

function useAuditLog() {
  return useInfiniteQuery({
    queryKey: ['admin', 'audit'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      apiRequest(ADMIN_AUDIT_PATH, {
        schema: auditPageSchema,
        query: { limit: AUDIT_PAGE_SIZE_DEFAULT, cursor: pageParam ?? undefined },
        signal,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

const KNOWN_ACTOR_ROLES = ['admin', 'editor', 'viewer', 'system', 'anonymous'] as const;

type KnownActorRole = (typeof KNOWN_ACTOR_ROLES)[number];

function isKnownActorRole(value: string): value is KnownActorRole {
  return (KNOWN_ACTOR_ROLES as readonly string[]).includes(value);
}

function useActorLabel(): (entry: AuditEntry) => string {
  const { t } = useTranslation();
  return (entry) => {
    if (entry.actorEmail !== null) return entry.actorEmail;
    if (entry.actorUserId !== null) return entry.actorUserId;
    return isKnownActorRole(entry.actorRole) ? t(`roles.${entry.actorRole}`) : entry.actorRole;
  };
}

function targetLabel(entry: AuditEntry): string | null {
  if (entry.targetType === null) return null;
  return entry.targetId === null ? entry.targetType : `${entry.targetType} ${entry.targetId}`;
}

/**
 * Identifiers and addresses are Latin: inside the Urdu (RTL) layout
 * they keep LTR order, so a long one is cut at its end rather than
 * its beginning, while still lining up with the column's edge.
 */
function LatinText({ children }: { children: ReactNode }) {
  return (
    <span dir="ltr" className="block truncate text-start rtl:text-end">
      {children}
    </span>
  );
}

/** Who did it: an email address or id (Latin), or a translated role name. */
function ActorText({ entry }: { entry: AuditEntry }) {
  const actorLabel = useActorLabel();
  return entry.actorEmail !== null || entry.actorUserId !== null ? (
    <LatinText>{actorLabel(entry)}</LatinText>
  ) : (
    <span className="block truncate">{actorLabel(entry)}</span>
  );
}

function JsonBlock({ title, value }: { title: string; value: Record<string, unknown> | null }) {
  const { t } = useTranslation();
  return (
    <section className="grid gap-1.5">
      <h3 className="eyebrow text-muted-foreground">{title}</h3>
      {value === null ? (
        <p className="text-sm text-muted-foreground">{t('audit.detail.none')}</p>
      ) : (
        <pre
          dir="ltr"
          tabIndex={0}
          className="max-h-56 overflow-auto rounded-md border border-border bg-muted p-3 text-start font-mono text-xs leading-relaxed"
        >
          {JSON.stringify(value, null, 2)}
        </pre>
      )}
    </section>
  );
}

function AuditDetailDialog({ entry, onClose }: { entry: AuditEntry | null; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormatters();
  const actorLabel = useActorLabel();

  return (
    <Dialog
      open={entry !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {entry !== null && (
        <DialogContent closeLabel={t('common.close')}>
          <DialogHeader>
            <DialogTitle>{t('audit.detail.title')}</DialogTitle>
            <DialogDescription>
              <span className="font-mono">{entry.action}</span>
              {' · '}
              {format.dateTime(entry.occurredAt)}
              {' · '}
              {actorLabel(entry)}
            </DialogDescription>
          </DialogHeader>
          {/* The table hides these two columns on narrow screens; here they are always shown. */}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t('audit.columns.target')}</dt>
            <dd className="font-mono text-xs leading-5 break-all rtl:text-end">
              {targetLabel(entry) ?? '–'}
            </dd>
            <dt className="text-muted-foreground">{t('audit.columns.ip')}</dt>
            <dd className="font-mono text-xs leading-5 break-all rtl:text-end">
              {entry.ip ?? '–'}
            </dd>
          </dl>
          <JsonBlock title={t('audit.detail.before')} value={entry.before} />
          <JsonBlock title={t('audit.detail.after')} value={entry.after} />
          {entry.requestId !== null && (
            <p className="text-sm text-muted-foreground">
              {t('audit.detail.requestId')}:{' '}
              <span className="font-mono text-xs">{entry.requestId}</span>
            </p>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

function AuditPage() {
  const { t } = useTranslation();
  const format = useFormatters();
  const audit = useAuditLog();
  const [selected, setSelected] = useState<AuditEntry | null>(null);
  const entries = audit.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <PageFrame title={t('audit.title')} description={t('audit.description')}>
      {audit.isPending ? (
        <div role="status" aria-label={t('common.loading')} className="grid gap-2">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-11" />
          ))}
        </div>
      ) : audit.isError && entries.length === 0 ? (
        <QueryError
          title={t('audit.loadError')}
          error={audit.error}
          retrying={audit.isFetching}
          onRetry={() => void audit.refetch()}
        />
      ) : entries.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">
          {t('audit.empty')}
        </p>
      ) : (
        <>
          <Table>
            <caption className="sr-only">{t('audit.tableCaption')}</caption>
            <TableHeader>
              <tr role="row">
                <TableHead>{t('audit.columns.time')}</TableHead>
                <TableHead>{t('audit.columns.actor')}</TableHead>
                <TableHead>{t('audit.columns.action')}</TableHead>
                <TableHead className="hidden md:table-cell">{t('audit.columns.target')}</TableHead>
                <TableHead className="hidden lg:table-cell">{t('audit.columns.ip')}</TableHead>
                <TableHead className="text-end">{t('audit.columns.details')}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id}>
                  {/* On phones the row is a card: action and "View", then who, then when. */}
                  <TableCell className="whitespace-nowrap text-muted-foreground max-sm:order-4 max-sm:basis-full max-sm:text-xs">
                    <time dateTime={entry.occurredAt}>{format.dateTime(entry.occurredAt)}</time>
                  </TableCell>
                  <TableCell className="max-sm:order-3 max-sm:min-w-0 max-sm:basis-full sm:max-w-48">
                    <ActorText entry={entry} />
                  </TableCell>
                  <TableCell className="max-sm:order-1 max-sm:min-w-0 max-sm:flex-1">
                    <span className="font-mono text-xs max-sm:text-sm">{entry.action}</span>
                  </TableCell>
                  <TableCell className="hidden max-w-56 md:table-cell">
                    {targetLabel(entry) === null ? (
                      <span className="text-muted-foreground">{t('audit.noTarget')}</span>
                    ) : (
                      <LatinText>{targetLabel(entry)}</LatinText>
                    )}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <span className="font-mono text-xs text-muted-foreground">
                      {entry.ip ?? '–'}
                    </span>
                  </TableCell>
                  <TableCell className="text-end max-sm:order-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('audit.viewDetails', { action: entry.action })}
                      onClick={() => {
                        setSelected(entry);
                      }}
                    >
                      {t('audit.view')}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {audit.isFetchNextPageError && (
            <QueryError
              title={t('audit.loadError')}
              error={audit.error}
              retrying={audit.isFetchingNextPage}
              onRetry={() => void audit.fetchNextPage()}
            />
          )}

          <div className="flex justify-center">
            {audit.hasNextPage ? (
              <Button
                variant="secondary"
                disabled={audit.isFetchingNextPage}
                aria-busy={audit.isFetchingNextPage}
                onClick={() => void audit.fetchNextPage()}
              >
                {audit.isFetchingNextPage && (
                  <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
                )}
                {audit.isFetchingNextPage ? t('audit.loadingMore') : t('audit.loadMore')}
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">{t('audit.end')}</p>
            )}
          </div>
        </>
      )}

      <AuditDetailDialog
        entry={selected}
        onClose={() => {
          setSelected(null);
        }}
      />
    </PageFrame>
  );
}

export { AuditPage };
