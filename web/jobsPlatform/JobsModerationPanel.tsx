import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArchiveRestore, EyeOff, ExternalLink, X } from 'lucide-react';
import { cn } from '@linearbits/shared/ui/cn';
import {
  useLatestRequest,
  AdminTable,
  type AdminColumn,
  AdminTabs,
  consoleChrome,
  btnCls,
  ErrorRetry,
  inputCls,
  Pager,
  ConfirmDialog,
  useToast,
} from './host';
import {
  hideModeratedJob,
  listModeratedJobs,
  restoreModeratedJob,
  type ModeratedJob,
} from './jobsAdminApi';
import { RestoreJobDialog } from './RestoreJobDialog';
import {
  Badge,
  FILTER_BAR_CLASS,
  FOOTER_CLASS,
  lastPageIfPastEnd,
  LINK_CLASS,
  publicEvidenceUrl,
  RangeLine,
  When,
} from './jobsUi';
import {
  isRoleCategory,
  MODERATION_REASON_INFO,
  MODERATION_REASONS,
  moderationReasonLabel,
  parseModerationReason,
  roleLabel,
  type RoleCategory,
} from './jobsVocabulary';

const PAGE_SIZE = 50;

type ListState = { rows: ModeratedJob[]; total: number; loading: boolean; error: string };

function pageFromParams(params: URLSearchParams): number {
  const n = Number(params.get('page'));
  return Number.isSafeInteger(n) && n > 1 ? n - 1 : 0;
}

/** Hide is offered unless the operator already hid it. */
function canHide(job: ModeratedJob): boolean {
  return job.moderationReason !== 'operator_hidden';
}

export function JobsModerationPanel({
  reload,
  pendingCount,
  onChanged,
}: {
  reload: number;
  /** The `not_it_role` total from the KPIs, shown on its filter before the list loads. */
  pendingCount: number | null;
  onChanged: () => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const reason = parseModerationReason(searchParams.get('reason'));
  const q = searchParams.get('q') ?? '';
  const page = pageFromParams(searchParams);
  const request = useLatestRequest();
  const [nonce, setNonce] = useState(0);
  const [list, setList] = useState<ListState>({ rows: [], total: 0, loading: true, error: '' });
  const [restoring, setRestoring] = useState<ModeratedJob | null>(null);
  const [hiding, setHiding] = useState<ModeratedJob | null>(null);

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

  const [draftQ, setDraftQ] = useState(q);
  useEffect(() => setDraftQ((current) => (current.trim() === q ? current : q)), [q]);
  useEffect(() => {
    if (draftQ.trim() === q) return;
    const timer = setTimeout(() => updateParams({ q: draftQ.trim() || null }), 300);
    return () => clearTimeout(timer);
  }, [draftQ, q, updateParams]);

  useEffect(() => {
    const id = request.begin();
    setList((current) => ({ ...current, loading: true }));
    void listModeratedJobs({ reason, q, limit: PAGE_SIZE, offset: page * PAGE_SIZE }).then(
      (res) => {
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
      },
    );
  }, [nonce, page, q, reason, reload, request]);

  /** After a decision: re-read this page (the row may leave the filter) and the KPI badges. */
  const afterChange = useCallback(() => {
    setNonce((n) => n + 1);
    onChanged();
  }, [onChanged]);

  const restore = useCallback(
    async (job: ModeratedJob, category: RoleCategory): Promise<string | null> => {
      const res = await restoreModeratedJob(job.id, category);
      if (!res.ok) return res.error;
      toast(`Restored “${job.title}” as ${roleLabel(category)}`, 'good');
      afterChange();
      return null;
    },
    [afterChange, toast],
  );

  const columns = useMemo<AdminColumn<ModeratedJob>[]>(
    () => [
      {
        id: 'title',
        header: 'Posting',
        cell: (row) => {
          const safeApplyUrl = publicEvidenceUrl(row.applyUrl);
          return (
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-1">
                <span className="max-w-[20rem] truncate font-semibold text-ink" title={row.title}>
                  {row.title}
                </span>
                {safeApplyUrl ? (
                  <a
                    href={safeApplyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => event.stopPropagation()}
                    aria-label={`Open the original posting for ${row.title}`}
                    className="shrink-0 text-ink3 hover:text-accent"
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                ) : null}
              </span>
              {row.department ? (
                <span className="truncate text-[11px] text-ink3">{row.department}</span>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'company',
        header: 'Company',
        hideBelow: 'md',
        cell: (row) => (
          <span className="flex flex-wrap items-center gap-1">
            <span className="max-w-[12rem] truncate text-ink2">{row.companyName}</span>
            {row.employerPosting ? <Badge tone="info">Hiring post</Badge> : null}
          </span>
        ),
      },
      {
        id: 'classifier',
        header: 'Classifier says',
        cell: (row) =>
          isRoleCategory(row.suggestedRole) ? (
            <Badge tone="good">{roleLabel(row.suggestedRole)}</Badge>
          ) : (
            <Badge tone="warn">Not a tech role</Badge>
          ),
      },
      {
        id: 'state',
        header: 'Decision',
        hideBelow: 'lg',
        cell: (row) => (
          <span className="flex flex-col gap-0.5">
            <span className="text-ink2">{moderationReasonLabel(row.moderationReason)}</span>
            {!row.hidden && isRoleCategory(row.roleCategory) ? (
              <span className="text-[11px] text-ink3">Shown as {roleLabel(row.roleCategory)}</span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'seen',
        header: 'Last seen',
        hideBelow: 'sm',
        cell: (row) => <When iso={row.lastSeenAt} />,
      },
      {
        id: 'actions',
        header: <span className="sr-only">Actions</span>,
        detail: false,
        cell: (row) => (
          <span className="flex justify-end gap-1">
            {row.status !== 'active' || row.isCanonical === false ? (
              <span className="self-center text-xs text-ink3">
                {row.status !== 'active' ? 'Posting closed' : 'Duplicate posting'}
              </span>
            ) : (
              <button
                type="button"
                className={btnCls}
                onClick={(event) => {
                  event.stopPropagation();
                  setRestoring(row);
                }}
              >
                <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                {row.hidden ? 'Restore' : 'Recategorize'}
                <span className="sr-only"> {row.title}</span>
              </button>
            )}
            {canHide(row) ? (
              <button
                type="button"
                className={cn(btnCls, 'hover:text-bad')}
                onClick={(event) => {
                  event.stopPropagation();
                  setHiding(row);
                }}
              >
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                Hide
                <span className="sr-only"> {row.title}</span>
              </button>
            ) : null}
          </span>
        ),
      },
    ],
    [],
  );

  const info = MODERATION_REASON_INFO[reason];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="search" aria-label="Filter the moderation queue" className={FILTER_BAR_CLASS}>
        <AdminTabs
          id="jobs-moderation-reason"
          label="Moderation reason"
          value={reason}
          onValueChange={(next) => updateParams({ reason: next === 'not_it_role' ? null : next })}
          tabs={MODERATION_REASONS.map((id) => ({
            id,
            label: MODERATION_REASON_INFO[id].label,
            ...(id === 'not_it_role' && pendingCount
              ? { badge: pendingCount.toLocaleString() }
              : {}),
            info: {
              summary: MODERATION_REASON_INFO[id].summary,
              points: MODERATION_REASON_INFO[id].points,
            },
          }))}
        />
        <input
          type="search"
          aria-label="Search title or company"
          placeholder="Search title or company…"
          value={draftQ}
          onChange={(event) => setDraftQ(event.target.value)}
          className={cn(inputCls, 'min-h-8 w-56 flex-none')}
        />
        {q ? (
          <button
            type="button"
            className={btnCls}
            onClick={() => {
              setDraftQ('');
              updateParams({ q: null });
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </button>
        ) : null}
      </div>
      <p className="shrink-0 border-b border-[color:color-mix(in_srgb,var(--border)_60%,transparent)] px-3 py-1.5 text-[11px] leading-4 text-ink3">
        {info.summary}
      </p>
      {list.error ? (
        <div className="shrink-0 px-3 pt-2">
          <ErrorRetry message={list.error} onRetry={() => setNonce((n) => n + 1)} layout="banner" />
        </div>
      ) : null}
      <AdminTable
        label="Moderation queue"
        rows={list.rows}
        columns={columns}
        rowKey={(row) => row.id}
        loading={list.loading}
        minWidth="42rem"
        detail={{
          title: (row) => row.title,
          subtitle: (row) => row.companyName,
          fields: (row) => [
            { label: 'Department', value: row.department },
            { label: 'Status', value: row.status },
            { label: 'First seen', value: <When iso={row.firstSeenAt} /> },
            { label: 'Job id', value: <span className="font-mono text-[11px]">{row.id}</span> },
            {
              label: 'Original posting',
              value: (() => {
                const safeApplyUrl = publicEvidenceUrl(row.applyUrl);
                if (safeApplyUrl) {
                  return (
                    <a
                      href={safeApplyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={LINK_CLASS}
                    >
                      {safeApplyUrl}
                    </a>
                  );
                }
                return row.applyUrl ? (
                  <span className="break-all text-ink2">{row.applyUrl}</span>
                ) : null;
              })(),
              wide: true,
            },
          ],
        }}
        empty={
          <div className={consoleChrome.empty}>
            {q
              ? 'No posting matches this search.'
              : reason === 'not_it_role'
                ? 'Nothing hidden by the classifier. Every ingested posting reads as a tech role.'
                : 'No postings in this state.'}
          </div>
        }
      />
      <div className={FOOTER_CLASS}>
        <RangeLine
          offset={page * PAGE_SIZE}
          count={list.rows.length}
          total={list.total}
          noun="postings"
        />
        <Pager
          page={page}
          pageSize={PAGE_SIZE}
          total={list.total}
          disabled={list.loading}
          onPage={(next) => updateParams({ page: next > 0 ? String(next + 1) : null }, false)}
        />
      </div>
      <RestoreJobDialog job={restoring} onClose={() => setRestoring(null)} onRestore={restore} />
      <ConfirmDialog
        open={hiding !== null}
        onClose={() => setHiding(null)}
        title="Hide this posting for good?"
        description={
          hiding
            ? `“${hiding.title}” at ${hiding.companyName} leaves the board, search, alerts and salary data. The sweep never brings it back; restore it here to undo.`
            : ''
        }
        confirmLabel="Hide posting"
        destructive
        onConfirm={async () => {
          if (!hiding) return;
          const res = await hideModeratedJob(hiding.id);
          if (!res.ok) throw new Error(res.error);
          toast(`Hid “${hiding.title}”`, 'good');
          afterChange();
        }}
      />
    </div>
  );
}
