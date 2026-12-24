import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  ArrowDownIcon,
  ArrowDownUpIcon,
  ArrowUpIcon,
  BellRingIcon,
  BotIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  Clock3Icon,
  Loader2Icon,
  StickyNoteIcon,
} from 'lucide-react';
import { TableRowEmpty } from '@linearbits/sdk/ui';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { StageDot } from './StageDot';
import { cn } from '@/lib/utils/cn';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  APPLICATION_STATUSES,
  PIPELINE_STAGES,
  stageOf,
  statusLabel,
  type PipelineStage,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { ApplicationActionsMenu } from './ApplicationActionsMenu';
import { FitBadge } from './ApplicationFit';
import { ApplicationMailBadge } from './ApplicationMailBadge';
import { applicationSources } from './applicationSource';
import {
  applicationCompany,
  applicationPay,
  applicationPlace,
  applicationTitle,
  postingNotice,
  stageEvent,
} from './applicationText';
import { interviewWhen, isStaleApplication, needsFollowUp } from './trackerSignals';
import type { ApplicationMailIndex } from './useApplicationMail';
import '../playCards.css';
import './applicationFit.css';

type SortKey = 'applied' | 'updated' | 'title' | 'company' | 'stage' | 'match';

export interface TableSort {
  key: SortKey;
  dir: 'asc' | 'desc';
}

const DEFAULT_TABLE_SORT: TableSort = { key: 'updated', dir: 'desc' };
const SORT_KEYS: readonly SortKey[] = ['updated', 'applied', 'title', 'company', 'stage', 'match'];

/** A `?sort=company-asc` value back to a sort; anything unknown is the default. */
export function parseTableSort(raw: string | null): TableSort {
  const [key, dir] = (raw ?? '').split('-');
  const sortKey = SORT_KEYS.find((candidate) => candidate === key);
  return sortKey && (dir === 'asc' || dir === 'desc') ? { key: sortKey, dir } : DEFAULT_TABLE_SORT;
}

/** The URL value for a sort; null for the default, which needs none. */
export function tableSortParam(sort: TableSort): string | null {
  return sort.key === DEFAULT_TABLE_SORT.key && sort.dir === DEFAULT_TABLE_SORT.dir
    ? null
    : `${sort.key}-${sort.dir}`;
}

function nextTableSort(current: TableSort, key: SortKey): TableSort {
  if (current.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: key === 'updated' || key === 'applied' || key === 'match' ? 'desc' : 'asc' };
}

const updatedAt = (app: Application) => Date.parse(app.updatedAt) || 0;

/** The table's row order, shared with the detail's previous/next. */
export function sortApplications(
  applications: readonly Application[],
  { key, dir }: TableSort,
): Application[] {
  const sign = dir === 'asc' ? 1 : -1;
  const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  return [...applications].sort((a, b) => {
    const tie = () => a.id.localeCompare(b.id);
    if (key === 'title') return sign * text(applicationTitle(a), applicationTitle(b)) || tie();
    if (key === 'company')
      return sign * text(applicationCompany(a), applicationCompany(b)) || tie();
    if (key === 'stage') {
      const order = APPLICATION_STATUSES.indexOf(a.status) - APPLICATION_STATUSES.indexOf(b.status);
      return order !== 0 ? sign * order : updatedAt(b) - updatedAt(a) || tie();
    }
    if (key === 'match') {
      if (!a.fit) return b.fit ? 1 : updatedAt(b) - updatedAt(a) || tie();
      if (!b.fit) return -1;
      return sign * (a.fit.score - b.fit.score) || tie();
    }
    if (key === 'applied') {
      const left = Date.parse(a.appliedAt ?? '');
      const right = Date.parse(b.appliedAt ?? '');
      if (!Number.isFinite(left)) return Number.isFinite(right) ? 1 : tie();
      if (!Number.isFinite(right)) return -1;
      return sign * (left - right) || tie();
    }
    return sign * (updatedAt(a) - updatedAt(b)) || tie();
  });
}

/** "Applied Nov 10, 2026, 3:04 PM": the exact moment behind a relative time. */
function eventTitle(verb: string, at: string): string | undefined {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return undefined;
  const when = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
  return `${verb.replace(/\s*·$/, '')} ${when}`;
}

const CELL = 'px-3 py-1.5';

/** A sortable column head: the arrow shows the active direction, or a hint on hover. */
function SortButton({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: SortKey;
  sort: TableSort;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sort.key === sortKey;
  const Arrow = active ? (sort.dir === 'asc' ? ArrowUpIcon : ArrowDownIcon) : ArrowDownUpIcon;
  return (
    <button
      tabIndex={0}
      type="button"
      onClick={() => onSort(sortKey)}
      className={cn(
        'group/sort inline-flex items-center gap-1 rounded-sm transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
        active && 'text-ink2',
        className,
      )}
    >
      {label}
      <Arrow
        className={cn(
          'h-3 w-3 transition-opacity',
          active ? 'opacity-80' : 'opacity-0 group-hover/sort:opacity-60',
        )}
        aria-hidden
      />
    </button>
  );
}

/** Dense Linear-style interactive applications table with inline stage control, sorting, and bulk select. */
export function PipelineTable({
  applications,
  interviews,
  mail,
  sort: controlledSort,
  onSortChange,
  selectedId,
  selectedIds,
  canMove,
  onToggleSelect,
  onToggleAll,
  onOpen,
  onMoveToStage,
  onMoveStatus,
  onAIApply,
  aiApplyProLocked = false,
  onSnooze,
  aiQueuedAppIds,
  aiApplyingAppId,
  emptyMessage,
}: {
  applications: Application[];
  interviews?: ReadonlyMap<string, InterviewEvent>;
  /** Mail activity per application id; a row with mail shows a badge under Signals. */
  mail?: ApplicationMailIndex | undefined;
  sort?: TableSort;
  onSortChange?: (sort: TableSort) => void;
  selectedId: string | null;
  selectedIds: ReadonlySet<string>;
  canMove: boolean;
  onToggleSelect: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
  onOpen: (id: string) => void;
  onMoveToStage: (app: Application, stage: PipelineStage) => void;
  onMoveStatus: (app: Application, status: ApplicationStatus) => void;
  onAIApply?: ((app: Application) => void) | undefined;
  aiApplyProLocked?: boolean;
  /** Hides a row until later (this device only); absent for read-only viewers. */
  onSnooze?: ((app: Application, days: number) => void) | undefined;
  aiQueuedAppIds?: ReadonlySet<string>;
  aiApplyingAppId?: string | null;
  /** The one row shown when there are no applications to list. */
  emptyMessage?: { title: string; description: ReactNode } | undefined;
}) {
  const [localSort, setLocalSort] = useState<TableSort>(DEFAULT_TABLE_SORT);
  const sort = controlledSort ?? localSort;
  const rootRef = useRef<HTMLDivElement>(null);

  const toggleSort = (key: SortKey) => {
    const next = nextTableSort(sort, key);
    if (onSortChange) onSortChange(next);
    else setLocalSort(next);
  };
  const ariaSort = (key: SortKey) =>
    sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined;

  const sorted = useMemo(() => sortApplications(applications, sort), [applications, sort]);

  const allSelected = sorted.length > 0 && sorted.every((app) => selectedIds.has(app.id));
  const someSelected = !allSelected && sorted.some((app) => selectedIds.has(app.id));
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const stepStage = (app: Application, direction: -1 | 1) => {
    const index = PIPELINE_STAGES.findIndex((stage) => stage.id === stageOf(app.status).id);
    const next = PIPELINE_STAGES[index + direction];
    if (!next) return;
    onMoveToStage(app, next);
    requestAnimationFrame(() =>
      rootRef.current
        ?.querySelector<HTMLElement>(`[data-application-id="${CSS.escape(app.id)}"]`)
        ?.focus(),
    );
  };

  const handleRowKey = (app: Application, event: KeyboardEvent<HTMLButtonElement>) => {
    if (!canMove || !event.shiftKey) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      stepStage(app, event.key === 'ArrowRight' ? 1 : -1);
    }
  };

  return (
    <div ref={rootRef} className="jobs-card overflow-hidden border-border-default bg-surface-100">
      <div
        className="max-h-[65dvh] overflow-auto overscroll-contain"
        tabIndex={0}
        role="region"
        aria-label="Scrollable applications table"
      >
        {/* Phones keep role, stage and actions; the role cell carries the company. */}
        <table className="w-full border-collapse text-left sm:min-w-[44rem]">
          <caption className="sr-only">
            Tracked applications. Open a role for its full record.
          </caption>
          <thead className="sticky top-0 z-10 bg-surface-100 shadow-[0_1px_0_var(--border-default,var(--jobs-hairline))]">
            <tr className="border-b border-border-default text-[length:var(--fs-xs)] font-medium text-foreground-lighter">
              {canMove ? (
                <th className="w-9 px-3 py-2">
                  <label className="jobs-row-check">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allSelected}
                      disabled={sorted.length === 0}
                      onChange={(event) => onToggleAll(event.target.checked)}
                      aria-label="Select all visible applications"
                      className="size-3.5 rounded border-edge accent-accent"
                    />
                  </label>
                </th>
              ) : null}
              <th className="px-3 py-2 font-medium" aria-sort={ariaSort('title')}>
                <SortButton label="Role" sortKey="title" sort={sort} onSort={toggleSort} />
              </th>
              <th className="px-3 py-2 font-medium max-sm:hidden" aria-sort={ariaSort('company')}>
                <SortButton label="Company" sortKey="company" sort={sort} onSort={toggleSort} />
              </th>
              <th className="px-3 py-2 font-medium max-sm:hidden" aria-sort={ariaSort('match')}>
                <SortButton label="Match" sortKey="match" sort={sort} onSort={toggleSort} />
              </th>
              <th className="px-3 py-2 font-medium" aria-sort={ariaSort('stage')}>
                <SortButton label="Stage" sortKey="stage" sort={sort} onSort={toggleSort} />
              </th>
              <th className="px-3 py-2 font-medium max-xl:hidden" aria-sort={ariaSort('applied')}>
                <SortButton label="Applied" sortKey="applied" sort={sort} onSort={toggleSort} />
              </th>
              <th className="px-3 py-2 font-medium max-sm:hidden">Signals</th>
              <th
                className="px-3 py-2 text-right font-medium max-sm:hidden"
                aria-sort={ariaSort('updated')}
              >
                <SortButton
                  label="Updated"
                  sortKey="updated"
                  sort={sort}
                  onSort={toggleSort}
                  className="ml-auto"
                />
              </th>
              <th className="w-10 py-2 pr-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-muted text-[length:var(--fs-xs)]">
            {sorted.length === 0 && emptyMessage ? (
              <TableRowEmpty colSpan={canMove ? 9 : 8} {...emptyMessage} />
            ) : null}
            {sorted.map((app) => {
              const title = applicationTitle(app);
              const company = applicationCompany(app);
              const place = applicationPlace(app);
              const pay = applicationPay(app);
              const source = applicationSources(app)[0]?.site;
              const posting = postingNotice(app);
              const event = stageEvent(app);
              const stage = stageOf(app.status);
              const closed =
                app.status === 'rejected' ||
                app.status === 'withdrawn' ||
                app.status === 'no_response';
              const interview = interviews?.get(app.id);
              const stale = !interview && isStaleApplication(app);
              const followUp = !interview && needsFollowUp(app);
              const checked = selectedIds.has(app.id);
              const aiQueued = Boolean(aiQueuedAppIds?.has(app.id));
              const aiApplying = aiApplyingAppId === app.id;
              return (
                <tr
                  key={app.id}
                  data-hue={stage.hue}
                  data-selected={selectedId === app.id || checked || undefined}
                  className="jobs-row"
                >
                  {canMove ? (
                    <td className={CELL}>
                      <label className="jobs-row-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleSelect(app.id)}
                          aria-label={`Select ${title} at ${company}`}
                          className="size-3.5 rounded border-edge accent-accent"
                        />
                      </label>
                    </td>
                  ) : null}
                  <td
                    className={cn(
                      CELL,
                      'max-w-[16rem] max-sm:w-full max-sm:max-w-0 xl:max-w-[20rem]',
                    )}
                  >
                    <button
                      tabIndex={0}
                      type="button"
                      data-application-id={app.id}
                      onClick={() => onOpen(app.id)}
                      onKeyDown={(e) => handleRowKey(app, e)}
                      title={place ? `${title} · ${place}` : title}
                      className="flex min-h-6 w-full min-w-0 flex-col items-start justify-center gap-0.5 text-left outline-none focus-visible:underline max-sm:min-h-10"
                    >
                      <span className="sr-only">
                        {closed
                          ? `${title} at ${company}.`
                          : `${title} at ${company}, ${statusLabel(app.status)}.`}
                      </span>
                      <span
                        aria-hidden
                        className="min-w-0 max-w-full text-[13px] font-medium leading-snug tracking-[-0.01em] text-ink [overflow-wrap:anywhere]"
                      >
                        {title}
                      </span>
                      {place || pay || source ? (
                        <span
                          aria-hidden
                          className="hidden max-w-full truncate text-ink3 sm:inline"
                        >
                          {[place, pay, source && `from ${source}`].filter(Boolean).join(' · ')}
                        </span>
                      ) : null}
                      <span aria-hidden className="max-w-full truncate text-ink3 sm:hidden">
                        {company}
                      </span>
                    </button>
                    {posting ? (
                      <span className="text-[11px] text-ink3" title={posting.title}>
                        {posting.label}
                      </span>
                    ) : null}
                  </td>
                  <td className={cn(CELL, 'max-w-[13rem] max-sm:hidden')}>
                    <div className="flex min-w-0 items-center gap-2">
                      <CompanyAvatar
                        name={company}
                        logoUrl={app.job?.companyLogoUrl}
                        slug={app.job?.companySlug}
                        className="h-5 w-5 rounded-md border-0"
                        initialsClassName="text-[11px]"
                      />
                      <span className="min-w-0 text-ink2 [overflow-wrap:anywhere]" title={company}>
                        {company}
                      </span>
                    </div>
                  </td>
                  <td className={cn(CELL, 'max-sm:hidden')}>
                    {app.fit ? <FitBadge fit={app.fit} /> : <span className="text-ink3">—</span>}
                  </td>
                  <td className={CELL}>
                    <div className="inline-flex items-center gap-1.5">
                      <StageDot stage={stage.id} />
                      {canMove ? (
                        // The native select sits invisibly over its label: phones force
                        // form controls to 16px, which made the stage column the widest.
                        <span className="relative inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-md pl-1 pr-0.5 text-[length:var(--fs-xs)] text-ink2 transition-colors focus-within:ring-2 focus-within:ring-[var(--jh-glow)] hover:bg-[var(--jh-soft-2)] hover:text-ink max-sm:h-10">
                          <span aria-hidden>{statusLabel(app.status)}</span>
                          {app.status === 'tentative' ? null : (
                            <ChevronDownIcon className="size-3 text-ink3" aria-hidden />
                          )}
                          <select
                            value={app.status}
                            aria-label={`Stage for ${title} at ${company}`}
                            disabled={app.status === 'tentative'}
                            onChange={(e) => onMoveStatus(app, e.target.value as ApplicationStatus)}
                            className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 disabled:cursor-default"
                          >
                            {APPLICATION_STATUSES.filter(
                              (status) => status !== 'tentative' || app.status === 'tentative',
                            ).map((status) => (
                              <option key={status} value={status}>
                                {statusLabel(status)}
                              </option>
                            ))}
                          </select>
                        </span>
                      ) : (
                        <span className="text-ink2">{statusLabel(app.status)}</span>
                      )}
                    </div>
                  </td>
                  <td className={cn(CELL, 'whitespace-nowrap text-ink3 max-xl:hidden')}>
                    {app.appliedAt && Number.isFinite(Date.parse(app.appliedAt)) ? (
                      <time dateTime={app.appliedAt} title={eventTitle('Applied', app.appliedAt)}>
                        {new Date(app.appliedAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </time>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className={cn(CELL, 'max-sm:hidden')}>
                    {/* One line per row: chips never stack and make a row three lines tall. */}
                    <div className="flex items-center gap-1 whitespace-nowrap">
                      <ApplicationMailBadge
                        summary={mail?.get(app.id)}
                        roleLabel={`${title} at ${company}`}
                      />
                      {app.status === 'saved' && (onAIApply || aiQueued) ? (
                        aiQueued ? (
                          <span className="jobs-tag">
                            <span aria-hidden className="jobs-dot jobs-dot--accent" />
                            AI queued
                          </span>
                        ) : (
                          <button
                            tabIndex={aiApplying ? -1 : 0}
                            type="button"
                            disabled={aiApplying}
                            aria-label={`AI Apply to ${title}`}
                            onClick={() => onAIApply?.(app)}
                            className="jobs-tag"
                          >
                            {aiApplying ? (
                              <Loader2Icon className="animate-spin" aria-hidden />
                            ) : (
                              <BotIcon aria-hidden />
                            )}
                            {aiApplyProLocked ? 'AI Apply · Pro' : 'AI Apply'}
                          </button>
                        )
                      ) : null}
                      {interview ? (
                        <span className="jobs-tag">
                          <CalendarClockIcon aria-hidden />
                          Interview {interviewWhen(interview.startsAt)}
                        </span>
                      ) : null}
                      {stale ? (
                        <span className="jobs-tag">
                          <Clock3Icon className="text-warn" aria-hidden />
                          Stale &gt;14d
                        </span>
                      ) : followUp ? (
                        <span className="jobs-tag">
                          <BellRingIcon className="text-warn" aria-hidden />
                          Follow up
                        </span>
                      ) : null}
                      {app.notes.trim() ? (
                        <span
                          title={app.notes}
                          role="img"
                          aria-label="Has notes"
                          className="jobs-tag text-ink3"
                        >
                          <StickyNoteIcon aria-hidden />
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td
                    className={cn(
                      CELL,
                      'whitespace-nowrap text-right tabular-nums text-ink3 max-sm:hidden',
                    )}
                  >
                    {/* The Stage column names the stage; this one only says when (the verb is in the tooltip). */}
                    <time dateTime={event.at} title={eventTitle(event.verb, event.at)}>
                      {relativeTime(event.at)}
                    </time>
                  </td>
                  <td className="py-1 pr-2 text-right">
                    <ApplicationActionsMenu
                      app={app}
                      onStep={canMove ? stepStage : undefined}
                      canStepBack={stage.id !== PIPELINE_STAGES[0]?.id}
                      canStepForward={stage.id !== PIPELINE_STAGES[PIPELINE_STAGES.length - 1]?.id}
                      onSnooze={onSnooze}
                      className="jobs-row-more"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
