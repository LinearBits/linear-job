import { useId, type ReactNode, type Ref } from 'react';
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  LayersIcon,
  Loader2Icon,
  PlusIcon,
  SaveIcon,
  SearchIcon,
  StarIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { WritingKitToolbar } from '../writing-kit/WritingKitToolbar';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_CHIP,
  APPLY_ICON_BTN,
  APPLY_INPUT,
  APPLY_LABEL,
} from '../applyUi';
import { TEMPLATE_KIND_LABELS, type JobTemplate } from './jobTemplates';
import type { LibraryFilter } from './libraryFilters';
import { LibraryFilterList, type LibraryFilterOption } from './TemplateLibraryList';

export interface TemplateSource {
  readonly id: string;
  readonly role: string;
  readonly company: string;
}

/** Search, the filter menu for narrow screens, and "New template". */
export function LibraryToolbar({
  options,
  filter,
  query,
  onFilter,
  onQuery,
  onCreate,
}: {
  readonly options: readonly LibraryFilterOption[];
  readonly filter: LibraryFilter;
  readonly query: string;
  readonly onFilter: (filter: LibraryFilter) => void;
  readonly onQuery: (query: string) => void;
  readonly onCreate: () => void;
}) {
  const searchId = useId();
  const active = options.find((option) => option.id === filter);
  const value = active ? `${active.label} · ${active.count}` : '';
  const controls = (
    <>
      <div className="lg:hidden">
        <FilterDropdown
          label="Family"
          value={value}
          ariaLabel={`Template family: ${value}`}
          active
          icon={LayersIcon}
          width={280}
        >
          {(close) => (
            <LibraryFilterList
              options={options}
              active={filter}
              onPick={(id) => {
                onFilter(id);
                close();
              }}
              className="max-h-[60dvh] overflow-y-auto overscroll-contain p-1.5"
            />
          )}
        </FilterDropdown>
      </div>
      <label
        htmlFor={searchId}
        className="relative block w-full min-w-0 flex-1 sm:w-64 sm:flex-none"
      >
        <span className="sr-only">Search templates</span>
        <SearchIcon
          className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
          aria-hidden
        />
        <input
          id={searchId}
          type="search"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !query) return;
            // The first Escape clears the search; the next one closes the dialog around it.
            event.preventDefault();
            event.stopPropagation();
            onQuery('');
          }}
          placeholder="Thank you, salary, referral…"
          className={cn(APPLY_INPUT, 'h-8 ps-8')}
        />
      </label>
      <button type="button" tabIndex={0} onClick={onCreate} className={APPLY_BTN_SECONDARY}>
        <PlusIcon className="size-3.5" aria-hidden />
        New template
      </button>
    </>
  );
  return (
    <WritingKitToolbar
      fallback={<div className="flex flex-wrap items-center gap-2">{controls}</div>}
    >
      {controls}
    </WritingKitToolbar>
  );
}

export function TrackedRolePicker({
  sources,
  value,
  onPick,
}: {
  readonly sources: readonly TemplateSource[];
  readonly value: string;
  readonly onPick: (id: string) => void;
}) {
  return (
    <label className="block">
      <span className={APPLY_LABEL}>Fill from a tracked role</span>
      <select
        value={value}
        onChange={(event) => onPick(event.target.value)}
        className={cn(APPLY_INPUT, 'mt-1')}
      >
        <option value="">Choose a role…</option>
        {sources.map((source) => (
          <option key={source.id} value={source.id}>
            {[source.role, source.company].filter(Boolean).join(', ')}
          </option>
        ))}
      </select>
    </label>
  );
}

export interface WriterSave {
  readonly label: string;
  readonly saving: boolean;
  /** Why it cannot be saved yet. */
  readonly blocker: string | null;
  readonly hintId: string;
  readonly onSave: () => void;
}

/** What is being written, and what can be done with it. */
export function WriterHeader({
  template,
  headingRef,
  starred,
  copied,
  save,
  menu,
  onBack,
  onStar,
  onCopy,
}: {
  readonly template: JobTemplate;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly starred: boolean;
  readonly copied: boolean;
  readonly save: WriterSave | null;
  readonly menu: ReactNode;
  readonly onBack: () => void;
  readonly onStar: () => void;
  readonly onCopy: () => void;
}) {
  const about = [template.when ?? template.group, template.description].filter(Boolean);
  return (
    <header className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-[var(--jobs-hairline)] px-3 py-3 sm:px-4">
      <button
        type="button"
        tabIndex={0}
        onClick={onBack}
        aria-label="Back to all templates"
        title="Back to all templates"
        className={APPLY_ICON_BTN}
      >
        <ArrowLeftIcon className="size-4 rtl:rotate-180" aria-hidden />
      </button>
      <div className="min-w-[min(100%,14rem)] flex-1">
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="m-0 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink focus:outline-none"
        >
          {template.title}
        </h3>
        <p className="m-0 mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink3">
          <span className={cn(APPLY_CHIP, 'shrink-0 text-[12px]')}>
            {template.own ? 'Yours' : TEMPLATE_KIND_LABELS[template.kind]}
          </span>
          {[...new Set(about)].map((words) => (
            <span key={words} className="min-w-0">
              {words}
            </span>
          ))}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <button
          type="button"
          tabIndex={0}
          aria-pressed={starred}
          aria-label={`Star ${template.title}`}
          title={starred ? 'Remove star' : 'Star'}
          onClick={onStar}
          className={cn(APPLY_ICON_BTN, starred && 'text-warn')}
        >
          <StarIcon className={cn('size-3.5', starred && 'fill-current')} aria-hidden />
        </button>
        {menu}
        {save ? (
          <button
            type="button"
            tabIndex={0}
            onClick={save.onSave}
            disabled={Boolean(save.blocker) || save.saving}
            {...(save.blocker ? { 'aria-describedby': save.hintId } : {})}
            className={APPLY_BTN_SECONDARY}
          >
            {save.saving ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <SaveIcon className="size-3.5" aria-hidden />
            )}
            {save.label}
          </button>
        ) : null}
        <button type="button" tabIndex={0} onClick={onCopy} className={APPLY_BTN_PRIMARY}>
          {copied ? (
            <CheckIcon className="size-3.5" aria-hidden />
          ) : (
            <CopyIcon className="size-3.5" aria-hidden />
          )}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </header>
  );
}
