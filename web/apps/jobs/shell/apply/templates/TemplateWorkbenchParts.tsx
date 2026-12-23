import type { ReactNode } from 'react';
import {
  BriefcaseIcon,
  ChevronDownIcon,
  EyeIcon,
  FileTextIcon,
  LayersIcon,
  ListChecksIcon,
  PenLineIcon,
  ScrollTextIcon,
  SearchIcon,
  UserRoundIcon,
} from 'lucide-react';
import { DropdownList, FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { WritingKitToolbar } from '../writing-kit/WritingKitToolbar';
import type { JobsSegment } from '@jobs/design/components/JobsCommandRow';
import {
  InboxAutoReplyIcon,
  InboxInterviewIcon,
  InboxOfferIcon,
  InboxRecruiterIcon,
} from '@jobs/design/components/InboxIcons';
import { cn } from '@/lib/utils/cn';
import { APPLY_INPUT, APPLY_LABEL } from '../applyUi';
import type { JobTemplate, TemplateContext, TemplateFamily } from './jobTemplates';

export type FamilyIcon = (props: { className?: string }) => ReactNode;

export const TEMPLATE_FAMILY_ICONS: Readonly<Record<TemplateFamily, FamilyIcon>> = {
  follow_up: InboxAutoReplyIcon,
  interview: InboxInterviewIcon,
  offer: InboxOfferIcon,
  networking: InboxRecruiterIcon,
  cover_letter: FileTextIcon,
  answer: ListChecksIcon,
  resume: ScrollTextIcon,
  hiring: BriefcaseIcon,
};

export type FamilyFilter = TemplateFamily | 'all' | 'suggested';

export interface TemplateSource {
  id: string;
  role: string;
  company: string;
}

export const VIEW_OPTIONS = [
  { id: 'edit', label: 'Edit', icon: PenLineIcon },
  { id: 'preview', label: 'Preview', icon: EyeIcon },
] as const satisfies readonly JobsSegment<'edit' | 'preview'>[];

/** `[[detail]]` and `{{token}}` slots, so the preview can mark what is left to fill. */
const SLOT_PATTERN = /(\[\[[^[\]\n]+\]\]|\{\{[^{}\n]+\}\})/g;

function withSlots(text: string): ReactNode[] {
  return text.split(SLOT_PATTERN).map((part, index) =>
    index % 2 === 1 ? (
      <mark
        key={index}
        className="rounded bg-[color-mix(in_oklab,var(--warn)_18%,transparent)] px-0.5 text-ink"
      >
        {part.slice(2, -2).trim()}
      </mark>
    ) : (
      part
    ),
  );
}

/** The draft as the recipient reads it, with every unfinished detail marked. */
export function TemplatePreview({
  isEmail,
  to,
  subject,
  body,
  className,
}: {
  isEmail: boolean;
  to: string;
  subject: string;
  body: string;
  className?: string | undefined;
}) {
  return (
    <section
      aria-label="Preview"
      className={cn(
        'flex min-w-0 flex-col gap-2 border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] p-4',
        className,
      )}
    >
      <p className="text-[12px] font-medium text-ink3">Preview</p>
      <div className="flex min-w-0 flex-col rounded-lg border border-[var(--jobs-hairline)] bg-panel shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
        {isEmail ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-[var(--jobs-hairline)] px-4 py-2.5 text-[12px]">
            <dt className="text-ink3">To</dt>
            <dd className="truncate text-ink2">{to || '—'}</dd>
            <dt className="text-ink3">Subject</dt>
            <dd className="font-medium text-ink [overflow-wrap:anywhere]">
              {subject ? withSlots(subject) : '—'}
            </dd>
          </dl>
        ) : null}
        <div className="whitespace-pre-wrap px-4 py-3 text-[length:var(--fs-xs)] leading-relaxed text-ink [overflow-wrap:anywhere]">
          {body.trim() ? (
            withSlots(body)
          ) : (
            <span className="text-ink3">Nothing to preview yet.</span>
          )}
        </div>
      </div>
    </section>
  );
}

export function TemplateListPane({
  visible,
  selectedId,
  query,
  family,
  compact,
  onChoose,
  onClearFilter,
}: {
  visible: readonly JobTemplate[];
  selectedId: string | undefined;
  query: string;
  family: FamilyFilter;
  compact: boolean;
  onChoose: (id: string) => void;
  onClearFilter: () => void;
}) {
  return (
    <ul
      aria-label="Templates"
      className={cn(
        'min-h-0 space-y-0.5 overflow-y-auto overscroll-contain rounded-[calc(var(--radius)+0.25rem)] border border-[var(--jobs-hairline)] p-1',
        compact
          ? 'max-h-60 lg:max-h-[min(64dvh,40rem)]'
          : 'max-h-72 lg:sticky lg:top-3 lg:max-h-[calc(100dvh-12rem)]',
      )}
    >
      {visible.length === 0 ? (
        <li className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[length:var(--fs-xs)] text-ink3">
          <span role="status">
            {query.trim()
              ? `No templates match “${query.trim()}”.`
              : 'No templates in this family.'}
          </span>
          {query.trim() || family !== 'all' ? (
            <button
              tabIndex={0}
              type="button"
              className="rounded-sm font-medium text-ink2 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              onClick={onClearFilter}
            >
              {query.trim() ? 'Clear search' : 'Show all templates'}
            </button>
          ) : null}
        </li>
      ) : (
        visible.map((template) => {
          const Icon = TEMPLATE_FAMILY_ICONS[template.family];
          const active = template.id === selectedId;
          return (
            <li key={template.id}>
              <button
                tabIndex={0}
                type="button"
                onClick={() => onChoose(template.id)}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                  active ? 'bg-[var(--jobs-muted-fill)]' : 'hover:bg-[var(--jobs-muted-fill)]',
                )}
              >
                <Icon
                  className={cn('mt-0.5 size-3.5 shrink-0', active ? 'text-ink' : 'text-ink3')}
                  aria-hidden
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[length:var(--fs-xs)] font-medium text-ink">
                    {template.title}
                  </span>
                  <span className="block truncate text-[12px] text-ink3">
                    {template.when ?? template.group ?? template.description}
                  </span>
                </span>
              </button>
            </li>
          );
        })
      )}
    </ul>
  );
}

export function TemplateContextFields({
  fillOpen,
  onToggleOpen,
  context,
  contextSummary,
  hasContext,
  sources,
  sourceId,
  selectedFamily,
  onPickSource,
  onContextChange,
  onClearContext,
}: {
  fillOpen: boolean;
  onToggleOpen: (open: boolean) => void;
  context: TemplateContext;
  contextSummary: string;
  hasContext: boolean;
  sources: readonly TemplateSource[];
  sourceId: string;
  selectedFamily: TemplateFamily;
  onPickSource: (id: string) => void;
  onContextChange: (key: 'role' | 'company' | 'contact' | 'myName', value: string) => void;
  onClearContext: () => void;
}) {
  return (
    <details
      open={fillOpen}
      onToggle={(event) => onToggleOpen(event.currentTarget.open)}
      className="group rounded-lg border border-[var(--jobs-hairline)]"
    >
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-1.5 text-[length:var(--fs-xs)] transition-colors hover:bg-[var(--jobs-muted-fill)] [&::-webkit-details-marker]:hidden">
        <UserRoundIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <span className="shrink-0 font-medium text-ink">Fill in</span>
        <span className="min-w-0 flex-1 truncate text-ink3">
          {contextSummary ||
            (sources.length > 0
              ? 'Pick a tracked role or type the names'
              : 'Role, company and names')}
        </span>
        <ChevronDownIcon
          className="size-3.5 shrink-0 text-ink3 transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <fieldset className="grid gap-2 border-t border-[var(--jobs-hairline)] p-3 sm:grid-cols-2">
        <legend className="sr-only">Role and names</legend>
        {sources.length > 0 && (
          <label className="sm:col-span-2">
            <span className={APPLY_LABEL}>From a tracked role</span>
            <select
              value={sourceId}
              onChange={(event) => onPickSource(event.target.value)}
              className={cn(APPLY_INPUT, 'mt-1')}
            >
              <option value="">Choose a role…</option>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.role} · {source.company}
                </option>
              ))}
            </select>
          </label>
        )}
        {(
          [
            ['role', 'Role'],
            ['company', 'Company'],
            ['contact', selectedFamily === 'hiring' ? 'Candidate name' : 'Recipient name'],
            ['myName', 'Your name'],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            <span className={APPLY_LABEL}>{label}</span>
            <input
              value={context[key] ?? ''}
              onChange={(event) => onContextChange(key, event.target.value)}
              className={cn(APPLY_INPUT, 'mt-1')}
              autoComplete="off"
            />
          </label>
        ))}
        {hasContext ? (
          <button
            tabIndex={0}
            type="button"
            data-testid="template-clear-context"
            onClick={onClearContext}
            className="justify-self-start rounded-sm text-[12px] font-medium text-ink3 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] sm:col-span-2"
          >
            Clear role &amp; recipient
          </button>
        ) : null}
      </fieldset>
    </details>
  );
}

export function TemplateFamilyToolbar({
  families,
  family,
  activeFamily,
  searchId,
  query,
  onPickFamily,
  onQueryChange,
}: {
  families: readonly { id: FamilyFilter; label: string; count: number; Icon: FamilyIcon }[];
  family: FamilyFilter;
  activeFamily: { id: FamilyFilter; label: string; count: number; Icon: FamilyIcon };
  searchId: string;
  query: string;
  onPickFamily: (id: FamilyFilter) => void;
  onQueryChange: (next: string) => void;
}) {
  const search = (
    <label htmlFor={searchId} className="relative block w-full min-w-0 sm:w-56">
      <span className="sr-only">Search templates</span>
      <SearchIcon
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
        aria-hidden
      />
      <input
        id={searchId}
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Search templates"
        className={cn(APPLY_INPUT, 'h-8 pl-8')}
      />
    </label>
  );

  return (
    <WritingKitToolbar
      fallback={
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <div
            role="group"
            aria-label="Template families"
            className="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1 pb-1 lg:flex-wrap lg:overflow-visible lg:pb-0"
          >
            {families.map((item) => {
              const Icon = item.Icon;
              return (
                <button
                  tabIndex={0}
                  key={item.id}
                  type="button"
                  onClick={() => onPickFamily(item.id)}
                  aria-pressed={family === item.id}
                  className={cn(
                    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                    family === item.id
                      ? 'bg-[var(--jobs-muted-fill)] text-ink'
                      : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
                  )}
                >
                  <Icon className="size-3.5" aria-hidden />
                  {item.label}
                  <span className="tabular-nums text-ink3">{item.count}</span>
                </button>
              );
            })}
          </div>
          <div className="lg:w-64">{search}</div>
        </div>
      }
    >
      <FilterDropdown
        label="Family"
        value={`${activeFamily.label} · ${activeFamily.count}`}
        ariaLabel={`Template family: ${activeFamily.label} · ${activeFamily.count}`}
        active
        icon={LayersIcon}
        width={280}
      >
        {(close) => (
          <DropdownList ariaLabel="Template families">
            {families.map((item) => {
              const Icon = item.Icon;
              const selected = item.id === family;
              return (
                <button
                  tabIndex={0}
                  key={item.id}
                  type="button"
                  data-option
                  aria-pressed={selected}
                  onClick={() => {
                    onPickFamily(item.id);
                    close();
                  }}
                  className={cn(
                    'flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 py-1 text-left text-[length:var(--fs-xs)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)]',
                    selected
                      ? 'bg-[var(--jobs-muted-fill)] font-medium text-ink'
                      : 'text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
                  )}
                >
                  <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <span className="tabular-nums text-ink3">{item.count}</span>
                </button>
              );
            })}
          </DropdownList>
        )}
      </FilterDropdown>
      {search}
    </WritingKitToolbar>
  );
}
