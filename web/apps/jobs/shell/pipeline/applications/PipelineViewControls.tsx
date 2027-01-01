import type { RefObject } from 'react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  SlidersHorizontalIcon,
  XIcon,
} from 'lucide-react';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { LEAD_SOURCE_LABELS, PRIORITY_LABELS } from '@jobs/shell/jobs/data/jobLabels';
import { PIPELINE_FILTER_PARAMS, PIPELINE_PAGE_SIZES, pipelineDate } from './pipelineView';

const FIELD = 'h-8 rounded-lg border border-edge bg-panel px-2 text-xs text-ink';
const FILTER_FIELD = `${FIELD} w-full min-w-0`;
const FILTER_LABELS: Record<
  'notes' | 'mail' | 'outcome' | 'source' | 'jobType' | 'priority' | 'leadSource' | 'workMode',
  Record<string, string>
> = {
  jobType: {
    full_time: 'Full-time',
    part_time: 'Part-time',
    contract: 'Contract',
    temporary: 'Temporary',
    internship: 'Internship',
  },
  priority: PRIORITY_LABELS,
  leadSource: LEAD_SOURCE_LABELS,
  workMode: { remote: 'Remote', hybrid: 'Hybrid', on_site: 'On-site' },
  notes: { yes: 'Has notes', no: 'Missing notes' },
  mail: { unread: 'Unread mail', reply: 'Employer wrote last', waiting: 'Waiting on a reply' },
  outcome: {
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
    no_response: 'No response',
    tentative: 'Tentative · needs review',
  },
  source: { aiapply: 'Imported from AIApply', forwarded: 'Forwarded recruiter email' },
};

export function PipelineFilterSummary({
  params,
  onChange,
  focusRef,
}: {
  params: URLSearchParams;
  onChange: (name: string, value: string | null) => void;
  focusRef: RefObject<HTMLInputElement | null>;
}) {
  const filters = PIPELINE_FILTER_PARAMS.flatMap<{
    name: (typeof PIPELINE_FILTER_PARAMS)[number];
    label: string;
  }>((name) => {
    const value = params.get(name);
    if (!value) return [];
    if (name === 'from' || name === 'to') {
      const date = pipelineDate(value);
      const day = date
        ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(
            new Date(date),
          )
        : value;
      return [{ name, label: `Applied ${name === 'from' ? 'from' : 'through'} ${day}` }];
    }
    const labels = FILTER_LABELS[name];
    const label = Object.hasOwn(labels, value) ? labels[value] : undefined;
    return [{ name, label: label ?? `Unknown ${name} filter` }];
  });
  if (filters.length === 0) return null;
  return (
    <ul aria-label="Applied tracker filters" className="flex flex-wrap gap-1.5">
      {filters.map(({ name, label }) => (
        <li key={name} className="min-w-0 max-w-full">
          <button
            tabIndex={0}
            type="button"
            aria-label={`Remove tracker filter ${label}`}
            className="flex min-h-9 items-center gap-1.5 rounded-lg border border-edge bg-panel px-2.5 py-1 text-start text-xs text-ink2 hover:bg-panel2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={(event) => {
              const item = event.currentTarget.closest('li');
              const adjacent = item?.nextElementSibling ?? item?.previousElementSibling;
              const next = adjacent?.querySelector('button');
              if (next) next.focus();
              else focusRef.current?.focus();
              onChange(name, null);
            }}
          >
            <span className="wrap-anywhere">{label}</span>
            <XIcon className="size-3.5 shrink-0" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function PipelineFilters({
  params,
  mailEnabled,
  onChange,
  onClear,
}: {
  params: URLSearchParams;
  mailEnabled: boolean;
  onChange: (name: string, value: string | null) => void;
  onClear: () => void;
}) {
  const count = PIPELINE_FILTER_PARAMS.filter((key) => params.has(key)).length;
  return (
    <FilterDropdown
      label="Filters"
      icon={SlidersHorizontalIcon}
      value={count ? String(count) : null}
      active={count > 0}
      width={320}
    >
      {() => (
        <fieldset className="grid gap-3 p-3 text-xs">
          <legend className="sr-only">Pipeline filters</legend>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              Job type
              <select
                className={FILTER_FIELD}
                aria-label="Filter by job type"
                value={params.get('jobType') ?? ''}
                onChange={(e) => onChange('jobType', e.target.value || null)}
              >
                <option value="">Any type</option>
                <option value="full_time">Full-time</option>
                <option value="part_time">Part-time</option>
                <option value="contract">Contract</option>
                <option value="temporary">Temporary</option>
                <option value="internship">Internship</option>
              </select>
            </label>
            <label className="grid gap-1">
              Priority
              <select
                className={FILTER_FIELD}
                aria-label="Filter by priority"
                value={params.get('priority') ?? ''}
                onChange={(e) => onChange('priority', e.target.value || null)}
              >
                <option value="">Any priority</option>
                <option value="high">P1 · High</option>
                <option value="medium">P2 · Normal</option>
                <option value="low">P3 · Low</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              Lead source
              <select
                className={FILTER_FIELD}
                aria-label="Filter by lead source"
                value={params.get('leadSource') ?? ''}
                onChange={(e) => onChange('leadSource', e.target.value || null)}
              >
                <option value="">Any lead source</option>
                {Object.entries(LEAD_SOURCE_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              Work mode
              <select
                className={FILTER_FIELD}
                aria-label="Filter by work mode"
                value={params.get('workMode') ?? ''}
                onChange={(e) => onChange('workMode', e.target.value || null)}
              >
                <option value="">Any mode</option>
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="on_site">On-site</option>
              </select>
            </label>
          </div>
          <label className="grid gap-1">
            Notes
            <select
              className={FILTER_FIELD}
              aria-label="Filter by notes"
              value={params.get('notes') ?? ''}
              onChange={(e) => onChange('notes', e.target.value || null)}
            >
              <option value="">Any notes</option>
              <option value="yes">Has notes</option>
              <option value="no">Missing notes</option>
            </select>
          </label>
          {mailEnabled && (
            <label className="grid gap-1">
              Email activity
              <select
                className={FILTER_FIELD}
                aria-label="Filter by email activity"
                value={params.get('mail') ?? ''}
                onChange={(e) => onChange('mail', e.target.value || null)}
              >
                <option value="">All activity</option>
                <option value="unread">Unread mail</option>
                <option value="reply">Employer wrote last</option>
                <option value="waiting">Waiting on a reply</option>
              </select>
            </label>
          )}
          <label className="grid gap-1">
            Outcome
            <select
              className={FILTER_FIELD}
              aria-label="Filter by outcome"
              value={params.get('outcome') ?? ''}
              onChange={(e) => onChange('outcome', e.target.value || null)}
            >
              <option value="">All outcomes</option>
              <option value="rejected">Rejected only</option>
              <option value="withdrawn">Withdrawn only</option>
              <option value="no_response">No response only</option>
              <option value="tentative">Tentative · needs review</option>
            </select>
          </label>
          <label className="grid gap-1">
            Source
            <select
              className={FILTER_FIELD}
              aria-label="Filter by source"
              value={params.get('source') ?? ''}
              onChange={(e) => onChange('source', e.target.value || null)}
            >
              <option value="">All sources</option>
              <option value="aiapply">Imported from AIApply</option>
              <option value="forwarded">Forwarded recruiter email</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              Applied from
              <input
                className={FILTER_FIELD}
                type="date"
                aria-label="Applied from"
                max={params.get('to') || undefined}
                value={params.get('from') ?? ''}
                onChange={(e) => onChange('from', e.target.value || null)}
              />
            </label>
            <label className="grid gap-1">
              Applied through
              <input
                className={FILTER_FIELD}
                type="date"
                aria-label="Applied through"
                min={params.get('from') || undefined}
                value={params.get('to') ?? ''}
                onChange={(e) => onChange('to', e.target.value || null)}
              />
            </label>
          </div>
          <p className="text-ink3">Dates are the day you applied, in your time zone.</p>
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-soft justify-center"
            onClick={onClear}
          >
            Clear all filters
          </button>
        </fieldset>
      )}
    </FilterDropdown>
  );
}

export function PipelinePagination({
  page,
  pageSize,
  total,
  shown,
  loading,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  shown: number;
  loading: boolean;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = (page - 1) * pageSize + 1;
  const controls = [
    { label: 'First page', icon: ChevronsLeftIcon, target: 1, disabled: page === 1 },
    { label: 'Previous page', icon: ChevronLeftIcon, target: page - 1, disabled: page === 1 },
    { label: 'Next page', icon: ChevronRightIcon, target: page + 1, disabled: page >= pages },
    { label: 'Last page', icon: ChevronsRightIcon, target: pages, disabled: page >= pages },
  ];
  return (
    <nav
      aria-label="Application pagination"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-edge bg-panel px-3 py-2 text-xs"
    >
      <p role="status" aria-live="polite" className="text-ink3 tabular-nums">
        {loading && !shown
          ? `Loading page ${page}…`
          : shown
            ? `${first}–${first + shown - 1} of ${total} applications`
            : '0 applications'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-ink3">
          Rows
          <select
            id="pipeline-rows-per-page"
            name="rows-per-page"
            className={FIELD}
            aria-label="Applications per page"
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
          >
            {PIPELINE_PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        {pages > 1 ? (
          <form
            aria-label="Choose an application page"
            className="flex flex-wrap items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.namedItem('trackerPage');
              if (loading || !(input instanceof HTMLInputElement) || !input.reportValidity())
                return;
              const next = input.valueAsNumber;
              if (Number.isInteger(next) && next >= 1 && next <= pages && next !== page)
                onPage(next);
            }}
          >
            <label className="flex items-center gap-1.5 text-ink3">
              Page
              <input
                key={page}
                name="trackerPage"
                className={`${FIELD} w-14 tabular-nums`}
                type="number"
                aria-label="Go to application page"
                min={1}
                max={pages}
                required
                defaultValue={page}
              />
              <span className="text-ink3">of {pages}</span>
            </label>
            <button
              tabIndex={loading ? -1 : 0}
              type="submit"
              disabled={loading}
              className="jobs-btn-soft min-h-8"
            >
              Go
            </button>
          </form>
        ) : null}
        {pages > 1
          ? controls.map(({ label, icon: Icon, target, disabled }) => (
              <button
                tabIndex={disabled || loading ? -1 : 0}
                key={label}
                type="button"
                aria-label={label}
                title={label}
                disabled={disabled || loading}
                className="jobs-btn-soft size-8 justify-center px-0 disabled:opacity-40"
                onClick={() => onPage(target)}
              >
                <Icon size={14} aria-hidden />
              </button>
            ))
          : null}
      </div>
    </nav>
  );
}
