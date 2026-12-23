import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { AIApplyRunRow } from './AIApplyRunRow';
import type { AIApplyRun, AIApplyRunStatus } from './aiApplyApi';
import { sameRunView } from './aiApplyHelpers';

const GROUPS: { id: string; title: string; statuses: AIApplyRunStatus[] }[] = [
  { id: 'needs', title: 'Needs you', statuses: ['needs_user'] },
  { id: 'running', title: 'In progress', statuses: ['running'] },
  { id: 'queued', title: 'Queued', statuses: ['queued'] },
  { id: 'done', title: 'Finished', statuses: ['submitted', 'failed', 'canceled'] },
];

const VIRTUAL_RUN_THRESHOLD = 150;

type VirtualRunItem =
  | { kind: 'heading'; id: string; title: string; count: number }
  | { kind: 'run'; run: AIApplyRun };

type RunRowUI = { open: boolean; reviewing: boolean; confirmNotSubmitted: boolean };
type StoredRunRowUI = {
  open?: boolean | undefined;
  reviewing?: boolean | undefined;
  confirmNotSubmitted?: boolean | undefined;
  reviewKey?: string | undefined;
};
type RowUIChange = (id: string, reviewKey: string, patch: Partial<RunRowUI>) => void;

function runUIKey(run: AIApplyRun): string {
  return `${run.id}:${run.status}:${run.queuedAt}:${run.attempts}:${run.totalAttempts}`;
}

function rowUIFor(run: AIApplyRun, saved: StoredRunRowUI | undefined): RunRowUI {
  const sameAttempt = saved?.reviewKey === runUIKey(run);
  return {
    open: saved?.open ?? false,
    reviewing: sameAttempt ? (saved?.reviewing ?? false) : false,
    confirmNotSubmitted: sameAttempt ? (saved?.confirmNotSubmitted ?? false) : false,
  };
}

export type RunAction = (
  run: AIApplyRun,
  action: 'cancel' | 'retry' | 'complete',
  confirmNotSubmitted?: boolean,
) => void;

const GROUP_HEADING =
  'flex items-center gap-1.5 px-3 pb-1 pt-2.5 text-[12px] font-medium text-ink3';

export function RunsCard({
  runs,
  busy,
  onAction,
  chronological = false,
  showStartGuide = false,
  filteredOut = false,
  title = 'Applications',
  showTitle = false,
  emptyContent,
  selectedRunId = null,
  onSelectRun,
  onViewProof,
  headerActions,
  applicationById,
}: {
  runs: AIApplyRun[];
  busy: string | null;
  onAction: RunAction;
  /** One list in the given order (search results, history) rather than status groups. */
  chronological?: boolean;
  showStartGuide?: boolean;
  filteredOut?: boolean;
  /** Names the list for assistive tech; shown when `showTitle`. */
  title?: string;
  showTitle?: boolean;
  emptyContent?: ReactNode;
  selectedRunId?: string | null | undefined;
  onSelectRun?: ((run: AIApplyRun) => void) | undefined;
  onViewProof?: ((run: AIApplyRun) => void) | undefined;
  headerActions?: ReactNode;
  applicationById?: ReadonlyMap<string, Application> | undefined;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [rowUI, setRowUI] = useState<Map<string, StoredRunRowUI>>(new Map());
  const updateRowUI = useCallback<RowUIChange>((id, reviewKey, patch) => {
    setRowUI((previous) => {
      const saved = previous.get(id);
      const sameAttempt = saved?.reviewKey === reviewKey;
      const next = new Map(previous);
      next.set(id, {
        open: saved?.open,
        reviewing: sameAttempt ? saved?.reviewing : false,
        confirmNotSubmitted: sameAttempt ? saved?.confirmNotSubmitted : false,
        ...patch,
        reviewKey,
      });
      return next;
    });
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const groups = useMemo(
    () =>
      chronological
        ? [{ id: 'results', title: '', items: runs }]
        : GROUPS.map((group) => ({
            id: group.id,
            title: group.title,
            items: runs.filter((run) => group.statuses.includes(run.status)),
          })).filter((group) => group.items.length > 0),
    [runs, chronological],
  );
  const virtualItems = useMemo<VirtualRunItem[]>(
    () =>
      groups.flatMap((group) => [
        ...(chronological
          ? []
          : [
              {
                kind: 'heading' as const,
                id: group.id,
                title: group.title,
                count: group.items.length,
              },
            ]),
        ...group.items.map((run) => ({ kind: 'run' as const, run })),
      ]),
    [groups, chronological],
  );
  // A status group already says the status; history and the Finished group need the word.
  const showStatusFor = (groupId: string) => chronological || groupId === 'done';

  const body =
    runs.length === 0 ? (
      (emptyContent ??
      (showStartGuide ? (
        <nav aria-label="Get started with AI Apply" className="flex flex-col gap-1.5 px-3 py-4">
          <p className="text-[length:var(--fs-xs)] font-medium text-ink">No applications yet</p>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-medium text-ink2">
            <li>
              <Link to={APPLY_CARDS.extension.to} className="hover:text-ink hover:underline">
                Set up extension
              </Link>
            </li>
            <li>
              <Link to={JOBS_PATHS.search} className="hover:text-ink hover:underline">
                Find jobs
              </Link>
            </li>
            <li>
              <Link to={JOBS_PATHS.applyCoverLetters} className="hover:text-ink hover:underline">
                Sample letters
              </Link>
            </li>
            <li>
              <Link to={APPLY_CARDS.answers.to} className="hover:text-ink hover:underline">
                Sample answers
              </Link>
            </li>
          </ul>
        </nav>
      ) : (
        <div className="px-3 py-5 text-center">
          <p className="text-[length:var(--fs-xs)] font-medium text-ink">
            {filteredOut ? 'No matching applications' : 'No applications yet'}
          </p>
          <p className="mt-0.5 text-[12px] text-ink3">
            {filteredOut
              ? 'Try another status, source or search.'
              : 'Queue a saved job to see each step here.'}
          </p>
        </div>
      )))
    ) : runs.length > VIRTUAL_RUN_THRESHOLD ? (
      <VirtualRunRows
        items={virtualItems}
        busy={busy}
        onAction={onAction}
        now={now}
        rowUI={rowUI}
        onRowUIChange={updateRowUI}
        selectedRunId={selectedRunId}
        onSelectRun={onSelectRun}
        onViewProof={onViewProof}
        applicationById={applicationById}
        chronological={chronological}
      />
    ) : (
      <div className="flex flex-col pb-1">
        {groups.map((group) => (
          <section
            key={group.id}
            aria-label={chronological ? 'Activity results' : group.title}
            className="flex flex-col"
          >
            {chronological ? null : (
              <h3 className={GROUP_HEADING}>
                {group.title}
                <span className="tabular-nums text-ink3/80">{group.items.length}</span>
              </h3>
            )}
            <ul className="flex flex-col divide-y divide-[var(--jobs-hairline)]">
              {group.items.map((run) => (
                <RunRow
                  key={run.id}
                  run={run}
                  application={applicationById?.get(run.applicationId) ?? null}
                  busy={busy}
                  onAction={onAction}
                  now={now}
                  rowUI={rowUIFor(run, rowUI.get(run.id))}
                  onRowUIChange={updateRowUI}
                  selected={selectedRunId === run.id}
                  onSelectRun={onSelectRun}
                  onViewProof={onViewProof}
                  showStatus={showStatusFor(group.id)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    );

  return (
    <section aria-label={title} className="flex min-w-0 flex-col">
      {showTitle || headerActions ? (
        <header className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--jobs-hairline)] px-3 py-1.5">
          {showTitle ? (
            <h2 className="truncate text-[length:var(--fs-xs)] font-semibold text-ink">{title}</h2>
          ) : (
            <span />
          )}
          {headerActions ? (
            <div className="flex flex-wrap items-center gap-1.5">{headerActions}</div>
          ) : null}
        </header>
      ) : null}
      {body}
    </section>
  );
}

function VirtualRunRows({
  items,
  busy,
  onAction,
  now,
  rowUI,
  onRowUIChange,
  selectedRunId,
  onSelectRun,
  onViewProof,
  applicationById,
  chronological,
}: {
  items: VirtualRunItem[];
  busy: string | null;
  onAction: RunAction;
  now: number;
  rowUI: Map<string, StoredRunRowUI>;
  onRowUIChange: RowUIChange;
  selectedRunId?: string | null | undefined;
  onSelectRun?: ((run: AIApplyRun) => void) | undefined;
  onViewProof?: ((run: AIApplyRun) => void) | undefined;
  applicationById?: ReadonlyMap<string, Application> | undefined;
  chronological: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => {
      const item = items[index];
      if (!item) return index;
      return item.kind === 'heading' ? `group:${item.id}` : item.run.id;
    },
    estimateSize: (index) => (items[index]?.kind === 'heading' ? 30 : 64),
    overscan: 8,
  });

  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label="Scrollable applications"
      tabIndex={0}
      className="overflow-y-auto overscroll-contain"
      style={{ height: '38rem', maxHeight: '60vh' }}
    >
      <ul className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const item = items[virtualRow.index];
          if (!item) return null;
          return (
            <li
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              className="absolute left-0 top-0 w-full border-b border-[var(--jobs-hairline)] last:border-0"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              {item.kind === 'heading' ? (
                <h3 className={GROUP_HEADING}>
                  {item.title}
                  <span className="tabular-nums text-ink3/80">{item.count}</span>
                </h3>
              ) : (
                <RunRow
                  run={item.run}
                  application={applicationById?.get(item.run.applicationId) ?? null}
                  busy={busy}
                  onAction={onAction}
                  now={now}
                  asDiv
                  rowUI={rowUIFor(item.run, rowUI.get(item.run.id))}
                  onRowUIChange={onRowUIChange}
                  selected={selectedRunId === item.run.id}
                  onSelectRun={onSelectRun}
                  onViewProof={onViewProof}
                  showStatus={
                    chronological || ['submitted', 'failed', 'canceled'].includes(item.run.status)
                  }
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RunRowView({
  run,
  application = null,
  busy,
  onAction,
  now,
  asDiv = false,
  rowUI,
  onRowUIChange,
  selected = false,
  onSelectRun,
  onViewProof,
  showStatus,
}: {
  run: AIApplyRun;
  application?: Application | null | undefined;
  /** The AI Apply action in flight, if any; rows disable theirs meanwhile. */
  busy: string | null;
  onAction: RunAction;
  now: number;
  asDiv?: boolean;
  rowUI: RunRowUI;
  onRowUIChange: RowUIChange;
  selected?: boolean;
  onSelectRun?: ((run: AIApplyRun) => void) | undefined;
  onViewProof?: ((run: AIApplyRun) => void) | undefined;
  showStatus: boolean;
}) {
  return (
    <AIApplyRunRow
      run={run}
      application={application}
      busy={busy}
      now={now}
      as={asDiv ? 'div' : 'li'}
      ui={rowUI}
      selected={selected}
      showStatus={showStatus}
      onUIChange={(patch) => onRowUIChange(run.id, runUIKey(run), patch)}
      onAction={onAction}
      onSelect={onSelectRun}
      onViewProof={onViewProof}
    />
  );
}

const RunRow = memo(
  RunRowView,
  (before, after) =>
    (before.busy === null) === (after.busy === null) &&
    before.onAction === after.onAction &&
    before.asDiv === after.asDiv &&
    before.onRowUIChange === after.onRowUIChange &&
    before.rowUI.open === after.rowUI.open &&
    before.rowUI.reviewing === after.rowUI.reviewing &&
    before.rowUI.confirmNotSubmitted === after.rowUI.confirmNotSubmitted &&
    before.selected === after.selected &&
    before.onSelectRun === after.onSelectRun &&
    before.onViewProof === after.onViewProof &&
    before.showStatus === after.showStatus &&
    before.application === after.application &&
    before.now === after.now &&
    sameRunView(before.run, after.run),
);
