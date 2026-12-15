import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ImagePlus, Pencil, Plus, Power, RefreshCw, Trash2, X } from 'lucide-react';
import { cn } from '@linearbits/shared/ui/cn';
import {
  useLatestRequest,
  AdminTable,
  type AdminColumn,
  type AdminTableDetail,
  type AdminTableSort,
  AdminTabs,
  consoleChrome,
  btnCls,
  ErrorRetry,
  inputCls,
  Pager,
  primaryBtnCls,
  useGuardedAction,
  useToast,
} from './host';
import { CompanyBoardDialog } from './CompanyBoardDialog';
import { DuplicatesMergePanel } from './DuplicatesMergePanel';
import { IngestSourcesList } from './IngestSourcesList';
import { SourceYieldPanel } from './SourceYieldPanel';
import { CompanyDiscoveryPanel } from './CompanyDiscoveryPanel';
import {
  deleteCompanyBoard,
  enrichCompanyLogo,
  listCompanyBoards,
  listIngestSources,
  pollCompanyBoard,
  setCompanyPolling,
  type CompanyBoard,
  type IngestSource,
} from './jobsAdminApi';
import {
  Badge,
  CompanyLogo,
  FILTER_BAR_CLASS,
  FOOTER_CLASS,
  RangeLine,
  TypedConfirmDialog,
  When,
} from './jobsUi';
import { sourceLabel } from './jobsVocabulary';
import { countLabel } from '@/lib/utils/plural';

const PAGE_SIZE = 50;

type SourcesView = 'boards' | 'feeds' | 'yield' | 'duplicates' | 'discovery';
type Origin = 'all' | 'curated' | 'feed';
type Polling = 'all' | 'on' | 'off';
type PollResult = 'all' | 'failed' | 'partial' | 'unknown';

const ORIGIN_LABEL: Record<Origin, string> = {
  all: 'Every board',
  curated: 'Curated',
  feed: 'From feeds',
};
const POLLING_LABEL: Record<Polling, string> = {
  all: 'Polling on or off',
  on: 'Polling on',
  off: 'Polling off',
};
const POLL_RESULT_LABEL: Record<PollResult, string> = {
  all: 'Every poll result',
  failed: 'Failed last poll',
  partial: 'Partial collection',
  unknown: 'Coverage not measured',
};

function parseView(value: string | null): SourcesView {
  return value === 'feeds' || value === 'yield' || value === 'duplicates' || value === 'discovery'
    ? value
    : 'boards';
}

const parseOrigin = (v: string | null): Origin => (v === 'curated' || v === 'feed' ? v : 'all');
const parsePolling = (v: string | null): Polling => (v === 'on' || v === 'off' ? v : 'all');
const parsePollResult = (v: string | null): PollResult =>
  v === 'failed' || v === 'partial' || v === 'unknown' ? v : 'all';

/**
 * Sort keys by column id. Kept outside the column definitions so sorting every
 * board does not re-run whenever a row's busy state changes the columns.
 */
type BoardSortValue = (row: CompanyBoard) => string | number;

const BOARD_SORT_VALUES = {
  name: (row) => row.name,
  provider: (row) => row.atsProvider,
  roles: (row) => row.activeJobCount,
  polled: (row) => row.lastPolledAt ?? '',
  polling: (row) => (row.pollEnabled ? 1 : 0),
} satisfies Record<string, BoardSortValue>;

const BOARD_SORT_BY_ID: Partial<Record<string, BoardSortValue>> = BOARD_SORT_VALUES;

function sortBoards(rows: CompanyBoard[], sort: AdminTableSort | null): CompanyBoard[] {
  const value = sort ? BOARD_SORT_BY_ID[sort.id] : undefined;
  if (!sort || !value) return rows;
  const sign = sort.direction === 'desc' ? -1 : 1;
  return rows.sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (typeof left === 'number' && typeof right === 'number') return sign * (left - right);
    return sign * String(left).localeCompare(String(right), undefined, { numeric: true });
  });
}

export function filterBoards(
  boards: readonly CompanyBoard[],
  filter: { q: string; origin: Origin; polling: Polling; status: PollResult },
): CompanyBoard[] {
  const q = filter.q.trim().toLowerCase();
  return boards.filter(
    (board) =>
      (!q ||
        board.name.toLowerCase().includes(q) ||
        board.slug.includes(q) ||
        board.atsProvider.toLowerCase().includes(q)) &&
      (filter.origin === 'all' || board.autoCreated === (filter.origin === 'feed')) &&
      (filter.polling === 'all' || board.pollEnabled === (filter.polling === 'on')) &&
      (filter.status === 'all' ||
        (filter.status === 'failed' && board.lastPollStatus === 'error') ||
        (filter.status === 'partial' && board.lastListingComplete === false) ||
        (filter.status === 'unknown' && board.lastListingComplete == null)),
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={cn(btnCls, 'size-8 px-0', danger && 'hover:text-bad')}
    >
      {children}
    </button>
  );
}

export function JobsSourcesPanel({ reload, onChanged }: { reload: number; onChanged: () => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const view = parseView(searchParams.get('view'));
  const origin = parseOrigin(searchParams.get('origin'));
  const polling = parsePolling(searchParams.get('polling'));
  const status = parsePollResult(searchParams.get('status'));
  const q = searchParams.get('q') ?? '';
  const [page, setPage] = useState(0);

  const boardsRequest = useLatestRequest();
  const sourcesRequest = useLatestRequest();
  // Boards and sources refresh on their own: a feed toggle or a policy save
  // cannot change a board row, and the board list is the expensive read (every
  // company joined to every role it ever listed).
  const [boardsNonce, setBoardsNonce] = useState(0);
  const [sourcesNonce, setSourcesNonce] = useState(0);
  const [boards, setBoards] = useState<{ rows: CompanyBoard[]; loading: boolean; error: string }>({
    rows: [],
    loading: true,
    error: '',
  });
  const [sources, setSources] = useState<{ rows: IngestSource[]; loading: boolean; error: string }>(
    { rows: [], loading: true, error: '' },
  );
  // Every board with an action in flight: one shared id re-enabled board A's
  // buttons as soon as board B was clicked, and B's when A's request finished.
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
  const busyRef = useRef(new Set<string>());
  const [editing, setEditing] = useState<{ board: CompanyBoard | null } | null>(null);
  const [deleting, setDeleting] = useState<CompanyBoard | null>(null);

  const refreshBoards = useCallback(() => setBoardsNonce((n) => n + 1), []);
  const refreshSources = useCallback(() => setSourcesNonce((n) => n + 1), []);

  // Read only once the boards view is open, and again only after a refresh.
  const boardsView = view === 'boards';
  const boardsLoadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!boardsView) return;
    const key = `${reload}:${boardsNonce}`;
    if (boardsLoadedFor.current === key) return;
    boardsLoadedFor.current = key;
    const id = boardsRequest.begin();
    setBoards((current) => ({ ...current, loading: true }));
    void listCompanyBoards().then((res) => {
      if (!boardsRequest.isLatest(id)) return;
      setBoards((current) =>
        res.ok
          ? { rows: res.data, loading: false, error: '' }
          : { ...current, loading: false, error: res.error },
      );
    });
  }, [boardsRequest, boardsNonce, boardsView, reload]);

  useEffect(() => {
    const id = sourcesRequest.begin();
    setSources((current) => ({ ...current, loading: true }));
    void listIngestSources().then((res) => {
      if (!sourcesRequest.isLatest(id)) return;
      setSources((current) =>
        res.ok
          ? { rows: res.data, loading: false, error: '' }
          : { ...current, loading: false, error: res.error },
      );
    });
  }, [sourcesRequest, sourcesNonce, reload]);

  const guardAction = useGuardedAction();
  const setParam = useCallback(
    (key: string, value: string | null) => {
      const apply = () => {
        setPage(0);
        setSearchParams(
          (current) => {
            const next = new URLSearchParams(current);
            if (value) next.set(key, value);
            else next.delete(key);
            return next;
          },
          { replace: true },
        );
      };
      if (key === 'view') {
        guardAction(apply);
      } else {
        apply();
      }
    },
    [guardAction, setSearchParams],
  );

  const [draftQ, setDraftQ] = useState(q);
  useEffect(() => setDraftQ((current) => (current.trim() === q ? current : q)), [q]);
  useEffect(() => {
    if (draftQ.trim() === q) return;
    const timer = setTimeout(() => setParam('q', draftQ.trim() || null), 250);
    return () => clearTimeout(timer);
  }, [draftQ, q, setParam]);

  const replaceBoard = useCallback((board: CompanyBoard) => {
    setBoards((current) => {
      const exists = current.rows.some((row) => row.id === board.id);
      return {
        ...current,
        rows: exists
          ? current.rows.map((row) => (row.id === board.id ? board : row))
          : [board, ...current.rows],
      };
    });
  }, []);

  const act = useCallback(
    async (board: CompanyBoard, kind: 'poll' | 'logo' | 'toggle') => {
      if (busyRef.current.has(board.id)) return;
      busyRef.current.add(board.id);
      setBusyIds((current) => new Set(current).add(board.id));
      try {
        if (kind === 'toggle') {
          const res = await setCompanyPolling(board.id, !board.pollEnabled);
          if (!res.ok) {
            toast(res.error, 'bad');
            return;
          }
          replaceBoard(res.data);
          onChanged();
          toast(`${board.name}: polling ${res.data.pollEnabled ? 'on' : 'off'}`, 'good');
          return;
        }
        const res =
          kind === 'poll' ? await pollCompanyBoard(board.id) : await enrichCompanyLogo(board.id);
        toast(
          res.ok
            ? kind === 'poll'
              ? `Polling ${board.name} in the background. Refresh in a minute for its roles.`
              : `Looking for ${board.name}’s logo. A real logo is never replaced.`
            : res.error,
          res.ok ? 'good' : 'bad',
        );
      } finally {
        busyRef.current.delete(board.id);
        setBusyIds((current) => {
          const next = new Set(current);
          next.delete(board.id);
          return next;
        });
      }
    },
    [onChanged, replaceBoard, toast],
  );

  const columns = useMemo<AdminColumn<CompanyBoard>[]>(
    () => [
      {
        id: 'name',
        header: 'Company',
        sortValue: BOARD_SORT_VALUES.name,
        cell: (row) => (
          <span className="flex min-w-0 items-center gap-2">
            <CompanyLogo name={row.name} logoUrl={row.logoUrl} />
            <span className="min-w-0">
              <span className="block max-w-[14rem] truncate font-semibold text-ink">
                {row.name}
              </span>
              <span className="block truncate font-mono text-[10px] text-ink3">{row.slug}</span>
            </span>
          </span>
        ),
      },
      {
        id: 'provider',
        header: 'Source',
        hideBelow: 'md',
        sortValue: BOARD_SORT_VALUES.provider,
        cell: (row) => (
          <span className="flex flex-wrap items-center gap-1">
            <span className="text-ink2">{sourceLabel(row.atsProvider)}</span>
            {row.autoCreated ? <Badge>feed</Badge> : null}
          </span>
        ),
      },
      {
        id: 'roles',
        header: 'Live roles',
        align: 'right',
        sortValue: BOARD_SORT_VALUES.roles,
        cell: (row) => <span className="tabular-nums">{row.activeJobCount.toLocaleString()}</span>,
      },
      {
        id: 'polled',
        header: 'Last polled',
        hideBelow: 'sm',
        sortValue: BOARD_SORT_VALUES.polled,
        cell: (row) => (
          <span className="flex flex-wrap items-center gap-1">
            <When iso={row.lastPolledAt} empty="Never" />
            {row.lastPollStatus === 'error' ? <Badge tone="bad">Failed</Badge> : null}
            {row.lastListingComplete === false ? <Badge tone="warn">Partial</Badge> : null}
          </span>
        ),
      },
      {
        id: 'polling',
        header: 'Polling',
        sortValue: BOARD_SORT_VALUES.polling,
        cell: (row) => (
          <button
            type="button"
            aria-pressed={row.pollEnabled}
            disabled={busyIds.has(row.id)}
            onClick={(event) => {
              event.stopPropagation();
              void act(row, 'toggle');
            }}
            className={cn(btnCls, row.pollEnabled ? 'text-good' : 'text-ink3')}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            {row.pollEnabled ? 'On' : 'Off'}
            <span className="sr-only"> — polling {row.name}</span>
          </button>
        ),
      },
      {
        id: 'actions',
        header: <span className="sr-only">Actions</span>,
        detail: false,
        cell: (row) => (
          <span className="flex justify-end gap-1">
            <IconButton
              label={`Poll ${row.name} now`}
              disabled={busyIds.has(row.id)}
              onClick={() => void act(row, 'poll')}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton
              label={`Find a logo for ${row.name}`}
              disabled={busyIds.has(row.id)}
              onClick={() => void act(row, 'logo')}
            >
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton label={`Edit ${row.name}`} onClick={() => setEditing({ board: row })}>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton label={`Delete ${row.name}`} danger onClick={() => setDeleting(row)}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </span>
        ),
      },
    ],
    [act, busyIds],
  );

  // Sorted here, across every filtered board, rather than by the table: the
  // table only sees the current page and would order 50 rows of 300.
  const [sort, setSort] = useState<AdminTableSort | null>({ id: 'roles', direction: 'desc' });
  const filtered = useMemo(
    () => sortBoards(filterBoards(boards.rows, { q, origin, polling, status }), sort),
    [boards.rows, origin, polling, q, sort, status],
  );
  const maxPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  const safePage = Math.min(page, maxPage);
  const pageRows = useMemo(
    () => filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [filtered, safePage],
  );

  // Stable, so the table does not re-signal the open record's sidebar on every
  // render (each keystroke in the search box re-renders this panel).
  const boardDetail = useMemo<AdminTableDetail<CompanyBoard>>(
    () => ({
      title: (row) => row.name,
      subtitle: (row) => `${sourceLabel(row.atsProvider)} · ${row.slug}`,
      fields: (row) => [
        {
          label: 'Board id',
          value: <span className="font-mono text-[11px]">{row.id}</span>,
        },
        { label: 'Added', value: <When iso={row.createdAt} /> },
        {
          label: 'Last successful collection',
          value:
            row.lastListingComplete == null
              ? 'Coverage not measured'
              : row.lastListingComplete
                ? 'Full source listing before filters'
                : 'Partial listing — additional jobs may exist',
        },
        ...(row.lastPollStatus === 'error'
          ? [
              { label: 'Last poll error', value: row.lastError || 'Unknown error' },
              { label: 'Failures in a row', value: row.consecutiveFailures ?? 1 },
            ]
          : []),
        {
          label: 'On the board',
          value: (
            <a
              href={`/jobs/search?company=${encodeURIComponent(row.slug)}`}
              target="_blank"
              rel="noreferrer"
              className="text-accent hover:underline"
            >
              Open its roles in Jobs
            </a>
          ),
        },
      ],
    }),
    [],
  );

  const hasFilters = q !== '' || origin !== 'all' || polling !== 'all' || status !== 'all';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={FILTER_BAR_CLASS}>
        <AdminTabs
          id="jobs-sources-view"
          label="Source views"
          value={view}
          onValueChange={(next) => setParam('view', next === 'boards' ? null : next)}
          tabs={[
            {
              id: 'discovery',
              label: 'Company discovery',
              info: {
                summary:
                  'Public career sources discovered from saved applications, with retry and missing-website controls.',
              },
            },
            {
              id: 'boards',
              label: `Company boards${boards.rows.length ? ` (${boards.rows.length.toLocaleString()})` : ''}`,
              info: {
                summary:
                  'Every company board Jobs polls: curated ATS boards an operator added, and boards aggregator feeds created on their own.',
                points: [
                  'Add a board from its careers URL, or by ATS and board identifier.',
                  'Switch a board’s polling off to keep its roles without refreshing them.',
                  'Poll one board now, look for a missing logo, re-point it, or delete it.',
                ],
                note: 'Deleting a board also deletes every role it listed; members’ tracked applications keep their own copy.',
              },
            },
            {
              id: 'feeds',
              label: `Feeds & ATS${sources.rows.length ? ` (${sources.rows.length})` : ''}`,
              info: {
                summary:
                  'The job feeds and ATS providers behind the boards, with their per-poll limits and pacing.',
                points: [
                  'Switch a feed or a whole ATS provider off, or change its fetch cap, priority and interval.',
                  'Poll one feed now to check it; a keyed feed waits for its API key on the API service.',
                ],
              },
            },
            {
              id: 'yield',
              label: 'Where jobs come from',
              info: {
                summary:
                  'How many tech roles each feed and ATS provider brings in, and the policy every source is filtered by.',
                points: [
                  'Live roles, new roles over 24 h, 7 d and 30 d, boards polling and failing, per source.',
                  'Choose the market (United States or worldwide) and which tech roles are kept.',
                  'Let feeds discover the public ATS boards their postings link to.',
                ],
              },
            },
            {
              id: 'duplicates',
              label: 'Duplicates & Suggestions',
              info: {
                summary:
                  'Review user-submitted company websites, merge duplicate company boards, and inspect or split cross-source job clusters.',
                points: [
                  'Approve submitted company URLs to immediately poll their public ATS, RSS, sitemap, or JSON-LD feed.',
                  'Run a cross-source dedupe sweep, promote a primary job, merge duplicate companies, or split false positives.',
                ],
              },
            },
          ]}
        />
        {view === 'boards' ? (
          <>
            <input
              type="search"
              aria-label="Search boards"
              placeholder="Search company or slug…"
              value={draftQ}
              onChange={(event) => setDraftQ(event.target.value)}
              className={cn(inputCls, 'min-h-8 w-52 flex-none')}
            />
            <select
              aria-label="Board origin"
              value={origin}
              onChange={(event) =>
                setParam('origin', event.target.value === 'all' ? null : event.target.value)
              }
              className={cn(inputCls, 'min-h-8 w-auto')}
            >
              {(Object.keys(ORIGIN_LABEL) as Origin[]).map((key) => (
                <option key={key} value={key}>
                  {ORIGIN_LABEL[key]}
                </option>
              ))}
            </select>
            <select
              aria-label="Polling"
              value={polling}
              onChange={(event) =>
                setParam('polling', event.target.value === 'all' ? null : event.target.value)
              }
              className={cn(inputCls, 'min-h-8 w-auto')}
            >
              {(Object.keys(POLLING_LABEL) as Polling[]).map((key) => (
                <option key={key} value={key}>
                  {POLLING_LABEL[key]}
                </option>
              ))}
            </select>
            <select
              aria-label="Poll result"
              value={status}
              onChange={(event) =>
                setParam('status', event.target.value === 'all' ? null : event.target.value)
              }
              className={cn(inputCls, 'min-h-8 w-auto')}
            >
              {(Object.keys(POLL_RESULT_LABEL) as PollResult[]).map((key) => (
                <option key={key} value={key}>
                  {POLL_RESULT_LABEL[key]}
                </option>
              ))}
            </select>
            {hasFilters ? (
              <button
                type="button"
                className={btnCls}
                onClick={() => {
                  setDraftQ('');
                  // Like every other filter change: the cleared list opens on its first page.
                  setPage(0);
                  setSearchParams(
                    (current) => {
                      const next = new URLSearchParams(current);
                      for (const key of ['q', 'origin', 'polling', 'status']) next.delete(key);
                      return next;
                    },
                    { replace: true },
                  );
                }}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Clear
              </button>
            ) : null}
            <button
              type="button"
              className={cn(primaryBtnCls, 'ms-auto')}
              onClick={() => setEditing({ board: null })}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add board
            </button>
          </>
        ) : null}
      </div>
      {view === 'discovery' ? (
        <CompanyDiscoveryPanel />
      ) : view === 'duplicates' ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <DuplicatesMergePanel
            onBoardChanged={() => {
              refreshBoards();
              onChanged();
            }}
          />
        </div>
      ) : view === 'yield' ? (
        <SourceYieldPanel
          sources={sources.rows}
          reload={reload + sourcesNonce}
          onChanged={() => {
            refreshSources();
            onChanged();
          }}
        />
      ) : view === 'feeds' ? (
        <IngestSourcesList
          sources={sources.rows}
          loading={sources.loading}
          error={sources.error}
          onRetry={refreshSources}
          onChanged={() => {
            refreshSources();
            // A feed poll adds roles and feed-made boards, so the board list is
            // stale too. Bumping it here only marks it: it is read again when
            // the boards view next opens, never from this view.
            refreshBoards();
            onChanged();
          }}
        />
      ) : (
        <>
          {boards.error ? (
            <div className="shrink-0 px-3 pt-2">
              <ErrorRetry message={boards.error} onRetry={refreshBoards} layout="banner" />
            </div>
          ) : null}
          <AdminTable
            label="Company boards"
            rows={pageRows}
            columns={columns}
            rowKey={(row) => row.id}
            loading={boards.loading}
            sort={sort}
            onSortChange={(next) => {
              setSort(next);
              setPage(0);
            }}
            minWidth="40rem"
            detail={boardDetail}
            empty={
              <div className={consoleChrome.empty}>
                {hasFilters
                  ? 'No board matches these filters.'
                  : 'No company boards yet. Add one to start polling.'}
              </div>
            }
          />
          <div className={FOOTER_CLASS}>
            <RangeLine
              offset={safePage * PAGE_SIZE}
              count={pageRows.length}
              total={filtered.length}
              noun="boards"
            />
            <span className="hidden sm:inline">
              {countLabel(filtered.filter((row) => row.pollEnabled).length, 'board')} polling in
              this view
            </span>
            <Pager
              page={safePage}
              pageSize={PAGE_SIZE}
              total={filtered.length}
              onPage={setPage}
              disabled={boards.loading}
            />
          </div>
        </>
      )}
      <CompanyBoardDialog
        open={editing !== null}
        board={editing?.board ?? null}
        onClose={() => setEditing(null)}
        onSaved={(board) => {
          replaceBoard(board);
          onChanged();
        }}
      />
      <TypedConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={deleting ? `Delete ${deleting.name}?` : ''}
        description={
          deleting
            ? `Stops polling and permanently deletes the board with its ${countLabel(deleting.activeJobCount, 'live role')}. This cannot be undone.`
            : ''
        }
        expected={deleting?.slug ?? ''}
        confirmLabel="Delete board"
        onConfirm={async () => {
          if (!deleting) return;
          const res = await deleteCompanyBoard(deleting.id);
          if (!res.ok) throw new Error(res.error);
          setBoards((current) => ({
            ...current,
            rows: current.rows.filter((row) => row.id !== deleting.id),
          }));
          toast(`${deleting.name} deleted`, 'good');
          onChanged();
        }}
      >
        <p className="text-xs text-ink2">
          To keep the roles but stop refreshing them, switch the board’s polling off instead.
          Members’ tracked applications keep their own copy of a deleted role.
        </p>
      </TypedConfirmDialog>
    </div>
  );
}
