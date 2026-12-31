import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MailCheckIcon, RotateCcwIcon } from 'lucide-react';
import { ToggleGroup, ToggleGroupItem } from '@linearbits/sdk/ui';
import {
  useLatestRequest,
  AdminTable,
  type AdminColumn,
  AdminTabs,
  consoleChrome,
  btnCls,
  ErrorRetry,
  Pager,
  ConfirmDialog,
  useToast,
} from './host';
import {
  listOutbox,
  resolveEmailApply,
  retryOutboxItem,
  type EmailApplyResolution,
  type JobsKpis,
  type OutboxItem,
} from './jobsAdminApi';
import { ResolveEmailApplyDialog } from './ResolveEmailApplyDialog';
import {
  Badge,
  FILTER_BAR_CLASS,
  FOOTER_CLASS,
  lastPageIfPastEnd,
  LINK_CLASS,
  RangeLine,
  useMemberLinks,
  When,
} from './jobsUi';
import { OUTBOX_KIND_INFO, OUTBOX_KINDS, parseOutboxKind, type OutboxKind } from './jobsVocabulary';
import { countLabel } from '@/lib/utils/plural';

const PAGE_SIZE = 50;

type ListState = { rows: OutboxItem[]; total: number; loading: boolean; error: string };

function badgeFor(kind: OutboxKind, outbox: JobsKpis['outbox'] | null): number {
  if (!outbox) return 0;
  if (kind === 'notification') return outbox.notificationDead;
  if (kind === 'forward') return outbox.forwardStuck;
  return outbox.emailApplyNeedsReview;
}

function pageFromParams(params: URLSearchParams): number {
  const n = Number(params.get('page'));
  return Number.isSafeInteger(n) && n > 1 ? n - 1 : 0;
}

export function JobsOutboxPanel({
  reload,
  outbox,
  onChanged,
}: {
  reload: number;
  outbox: JobsKpis['outbox'] | null;
  onChanged: () => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const kind = parseOutboxKind(searchParams.get('kind'));
  const rawState = searchParams.get('state') ?? '';
  const stateFilter =
    kind === 'notification' && (rawState === 'dead_lettered' || rawState === 'suppressed')
      ? rawState
      : '';
  const page = pageFromParams(searchParams);
  const request = useLatestRequest();
  const [nonce, setNonce] = useState(0);
  const [list, setList] = useState<ListState>({ rows: [], total: 0, loading: true, error: '' });
  const [retrying, setRetrying] = useState<OutboxItem | null>(null);
  const [resolving, setResolving] = useState<OutboxItem | null>(null);
  const { member, sheet } = useMemberLinks();

  const updateParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          if (resetPage) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const updateParamsRef = useRef(updateParams);
  updateParamsRef.current = updateParams;

  useEffect(() => {
    const id = request.begin();
    // Another queue's rows must not sit under this queue's name while it loads or fails.
    setList((current) => ({
      ...current,
      rows: current.rows.every((row) => row.kind === kind) ? current.rows : [],
      loading: true,
    }));
    void listOutbox({
      kind,
      ...(stateFilter ? { state: stateFilter } : {}),
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    }).then((res) => {
      if (!request.isLatest(id)) return;
      const last = res.ok
        ? lastPageIfPastEnd(page, res.data.items.length, res.data.total, PAGE_SIZE)
        : null;
      if (last !== null) {
        updateParamsRef.current({ page: last > 0 ? String(last + 1) : null }, false);
        return;
      }
      setList((current) =>
        res.ok
          ? { rows: res.data.items, total: res.data.total, loading: false, error: '' }
          : { ...current, loading: false, error: res.error },
      );
    });
  }, [kind, nonce, page, reload, request, stateFilter]);

  const afterChange = useCallback(() => {
    setNonce((n) => n + 1);
    onChanged();
  }, [onChanged]);

  const resolve = useCallback(
    async (
      item: OutboxItem,
      input: { resolution: EmailApplyResolution; providerId: string; note: string },
    ): Promise<string | null> => {
      const res = await resolveEmailApply(item.id, input);
      if (!res.ok) return res.error;
      toast(
        res.data.resolution === 'confirmed_sent'
          ? 'Recorded as sent; the application stays applied'
          : `Recorded as not sent; the credit was refunded (balance ${res.data.creditsBalance})`,
        'good',
      );
      afterChange();
      return null;
    },
    [afterChange, toast],
  );

  const columns = useMemo<AdminColumn<OutboxItem>[]>(
    () => [
      {
        id: 'created',
        header: 'Queued',
        cell: (row) => <When iso={row.createdAt} />,
      },
      {
        id: 'to',
        header: 'Recipient',
        cell: (row) => member(row.profileId, row.toAddress),
      },
      {
        id: 'subject',
        header: 'Email',
        hideBelow: 'md',
        cell: (row) => (
          <span className="flex min-w-0 flex-col">
            <span className="max-w-[18rem] truncate text-ink2" title={row.subject}>
              {row.subject || (kind === 'forward' ? 'Forwarded recruiter mail' : '—')}
            </span>
            {row.event ? <span className="text-[12px] text-ink3">{row.event}</span> : null}
          </span>
        ),
      },
      {
        id: 'state',
        header: 'State',
        hideBelow: 'sm',
        cell: (row) => (
          <Badge
            tone={
              row.state === 'suppressed'
                ? 'warn'
                : row.state === 'dead_lettered'
                  ? 'bad'
                  : 'neutral'
            }
          >
            {row.state === 'suppressed'
              ? 'Suppressed'
              : row.state === 'dead_lettered'
                ? 'Dead-lettered'
                : row.state === 'needs_review'
                  ? 'Needs review'
                  : 'Retrying'}
          </Badge>
        ),
      },
      {
        id: 'attempts',
        header: 'Attempts',
        align: 'right',
        hideBelow: 'sm',
        cell: (row) => <span className="tabular-nums">{row.attempts}</span>,
      },
      {
        id: 'error',
        header: 'Last error',
        cell: (row) => (
          <span
            className="line-clamp-2 max-w-[20rem] break-words text-[12px] text-bad"
            title={row.lastError}
          >
            {row.lastError || <span className="text-ink3">None recorded</span>}
          </span>
        ),
      },
      {
        id: 'actions',
        header: <span className="sr-only">Actions</span>,
        detail: false,
        cell: (row) =>
          row.kind === 'email_apply' ? (
            <button
              tabIndex={0}
              type="button"
              className={btnCls}
              onClick={(event) => {
                event.stopPropagation();
                setResolving(row);
              }}
            >
              <MailCheckIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Resolve
            </button>
          ) : row.state === 'suppressed' ? (
            <span
              className="text-[12px] text-ink3"
              title="Recipient bounced or marked spam; retry is blocked while suppressed"
            >
              Blocked
            </span>
          ) : (
            <button
              tabIndex={0}
              type="button"
              className={btnCls}
              onClick={(event) => {
                event.stopPropagation();
                setRetrying(row);
              }}
            >
              <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          ),
      },
    ],
    [kind, member],
  );

  const info = OUTBOX_KIND_INFO[kind];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={FILTER_BAR_CLASS}>
        <AdminTabs
          id="jobs-outbox-kind"
          label="Mail queue"
          value={kind}
          onValueChange={(next) =>
            updateParams({ kind: next === 'notification' ? null : next, state: null })
          }
          tabs={OUTBOX_KINDS.map((id) => {
            const count = badgeFor(id, outbox);
            return {
              id,
              label: OUTBOX_KIND_INFO[id].label,
              ...(count > 0 ? { badge: count.toLocaleString() } : {}),
              info: { summary: OUTBOX_KIND_INFO[id].summary, points: OUTBOX_KIND_INFO[id].points },
            };
          })}
        />
        {kind === 'notification' ? (
          <ToggleGroup
            type="single"
            size="sm"
            aria-label="State filter"
            value={stateFilter || 'all'}
            onValueChange={(next) => updateParams({ state: next === 'all' ? null : next })}
          >
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            <ToggleGroupItem value="dead_lettered">Dead-lettered</ToggleGroupItem>
            <ToggleGroupItem value="suppressed">Suppressed</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
      </div>
      <p className="shrink-0 border-b border-[color:color-mix(in_srgb,var(--border)_60%,transparent)] px-3 py-1.5 text-[12px] leading-4 text-ink3">
        {info.summary}
      </p>
      {list.error ? (
        <div className="shrink-0 px-3 pt-2">
          <ErrorRetry message={list.error} onRetry={() => setNonce((n) => n + 1)} layout="banner" />
        </div>
      ) : null}
      {list.error && list.rows.length === 0 ? null : (
        <AdminTable
          label={`${info.label} needing an operator`}
          rows={list.rows}
          columns={columns}
          rowKey={(row) => `${row.kind}:${row.id}`}
          loading={list.loading}
          minWidth="40rem"
          detail={{
            title: (row) => row.subject || row.toAddress,
            subtitle: () => info.label,
            fields: (row) => [
              { label: 'Id', value: <span className="font-mono text-[12px]">{row.id}</span> },
              { label: 'State', value: row.state },
              {
                label: 'Next attempt',
                value: <When iso={row.nextAttemptAt} empty="Not scheduled" />,
              },
              {
                label: 'Profile id',
                value: <span className="font-mono text-[12px]">{row.profileId}</span>,
              },
              { label: 'Last error', value: row.lastError, wide: true },
            ],
          }}
          empty={
            <div className={consoleChrome.empty}>
              {stateFilter ? (
                <>
                  No {stateFilter === 'suppressed' ? 'suppressed' : 'dead-lettered'} notification.{' '}
                  <button
                    tabIndex={0}
                    type="button"
                    className={LINK_CLASS}
                    onClick={() => updateParams({ state: null })}
                  >
                    Show all
                  </button>
                </>
              ) : kind === 'email_apply' ? (
                'No email application is waiting for a decision.'
              ) : (
                `Nothing stuck. Every ${kind === 'forward' ? 'forward' : 'notification'} is delivered or still retrying on its own.`
              )}
            </div>
          }
        />
      )}
      <div className={FOOTER_CLASS}>
        <RangeLine
          offset={page * PAGE_SIZE}
          count={list.rows.length}
          total={list.total}
          noun="emails"
        />
        <Pager
          page={page}
          pageSize={PAGE_SIZE}
          total={list.total}
          disabled={list.loading}
          onPage={(next) => updateParams({ page: next > 0 ? String(next + 1) : null }, false)}
        />
      </div>
      <ConfirmDialog
        open={retrying !== null}
        onClose={() => setRetrying(null)}
        title="Send this email again?"
        description={
          retrying
            ? `Queues the ${retrying.kind === 'forward' ? 'forward' : 'notification'} to ${retrying.toAddress} for an immediate attempt with a fresh budget (it has failed ${countLabel(retrying.attempts, 'time')}). Fix the cause first or it will fail the same way.`
            : ''
        }
        confirmLabel="Retry now"
        onConfirm={async () => {
          if (!retrying || retrying.kind === 'email_apply') return;
          const res = await retryOutboxItem(retrying.kind, retrying.id);
          if (!res.ok) throw new Error(res.error);
          toast(`Queued again for ${retrying.toAddress}`, 'good');
          afterChange();
        }}
      />
      <ResolveEmailApplyDialog
        item={resolving}
        onClose={() => setResolving(null)}
        onResolve={resolve}
      />
      {sheet}
    </div>
  );
}
