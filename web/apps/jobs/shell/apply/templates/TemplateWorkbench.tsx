import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import { useUnsavedGuard } from '../useUnsavedGuard';
import { hasLetterPlaceholders } from '../cover-letters/letterPlaceholders';
import {
  ANSWER_MAX_CHARS,
  LETTER_MAX_CHARS,
  overLimitMessage,
  unfinishedTemplateMessage,
} from '../applyLimits';
import { Link } from 'react-router-dom';
import {
  Briefcase,
  Check,
  ChevronDown,
  Copy,
  Download,
  Eye,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  Mail,
  PenLine,
  RotateCcw,
  Save,
  ScrollText,
  Search,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { JobsSegmented, type JobsSegment } from '@jobs/design/components/JobsCommandRow';
import {
  InboxOfferIcon,
  InboxInterviewIcon,
  InboxRecruiterIcon,
  InboxAutoReplyIcon,
} from '@jobs/design/components/InboxIcons';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { DropdownList, FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { WritingKitToolbar } from '../writing-kit/WritingKitToolbar';
// Filter pills and their popovers (the pill's on-state and panel styles).
import '@jobs/shell/hub/shared/jobSearch.css';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { createAnswer, createCoverLetter } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { templateFields } from '../starterTemplates';
import { TemplateFieldGuide } from '../TemplateFieldGuide';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_CHIP,
  APPLY_INPUT,
  APPLY_LABEL,
  APPLY_TEXTAREA,
} from '../applyUi';
import {
  TEMPLATE_FAMILIES,
  TEMPLATE_KIND_LABELS,
  allJobTemplates,
  fillTemplateText,
  searchJobTemplates,
  wordCount,
  type JobTemplate,
  type TemplateContext,
  type TemplateFamily,
} from './jobTemplates';
import { mailtoLink } from './mailtoLink';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';

export type FamilyIcon = (props: { className?: string }) => ReactNode;

const TEMPLATE_FAMILY_ICONS: Readonly<Record<TemplateFamily, FamilyIcon>> = {
  follow_up: InboxAutoReplyIcon,
  interview: InboxInterviewIcon,
  offer: InboxOfferIcon,
  networking: InboxRecruiterIcon,
  cover_letter: FileText,
  answer: ListChecks,
  resume: ScrollText,
  hiring: Briefcase,
};

export type FamilyFilter = TemplateFamily | 'all' | 'suggested';

export interface TemplateSource {
  id: string;
  role: string;
  company: string;
}

interface Draft {
  templateId: string;
  subject: string;
  body: string;
}

/**
 * The template library: pick a family, search, then finish a draft whose role,
 * company, and names come from the context. Copy, email, or save it.
 */
export function TemplateWorkbench({
  context: initialContext = {},
  sources = [],
  suggested = [],
  initialFamily,
  initialTemplateId,
  canSave,
  compact = false,
  onSelectionChange,
}: {
  context?: TemplateContext;
  sources?: readonly TemplateSource[];
  suggested?: readonly JobTemplate[];
  initialFamily?: FamilyFilter;
  initialTemplateId?: string;
  canSave: boolean;
  compact?: boolean;
  /** Called with the open family and template, so a page can keep them in its URL. */
  onSelectionChange?: (family: FamilyFilter, templateId: string | null) => void;
}) {
  const library = allJobTemplates();
  const [family, setFamily] = useState<FamilyFilter>(
    initialFamily ?? (suggested.length > 0 ? 'suggested' : 'follow_up'),
  );
  const [query, setQuery] = useState('');
  const [context, setContext] = useState<TemplateContext>(initialContext);
  const [sourceId, setSourceId] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialTemplateId ?? null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Below the three-column width, the draft and its preview share one column. */
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  /** The role and names fold to one summary line; the detail guide covers the rest. */
  const [fillOpen, setFillOpen] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  const searchId = useId();
  const { push: toast } = useToast();

  // The profile name can land after first render; only fill a blank field.
  const profileName = initialContext.myName;
  useEffect(() => {
    if (!profileName) return;
    setContext((prev) => (prev.myName ? prev : { ...prev, myName: profileName }));
  }, [profileName]);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  const familyCounts = useMemo(() => {
    const counts = new Map<TemplateFamily, number>();
    for (const template of library) {
      counts.set(template.family, (counts.get(template.family) ?? 0) + 1);
    }
    return counts;
  }, [library]);

  const visible = useMemo(() => {
    const pool =
      family === 'all'
        ? library
        : family === 'suggested'
          ? suggested
          : library.filter((template) => template.family === family);
    return searchJobTemplates(pool, query);
  }, [family, library, query, suggested]);

  const selected = visible.find((template) => template.id === selectedId) ?? visible[0] ?? null;

  const filled = useMemo(
    () =>
      selected
        ? {
            subject: selected.subject ? fillTemplateText(selected.subject, context) : '',
            body: fillTemplateText(selected.body, context),
          }
        : { subject: '', body: '' },
    [context, selected],
  );
  const editing = selected && draft?.templateId === selected.id ? draft : null;
  useUnsavedGuard(
    editing !== null && (editing.subject !== filled.subject || editing.body !== filled.body),
  );
  const selectedTemplateId = selected?.id ?? null;
  const selectionListener = useRef(onSelectionChange);
  selectionListener.current = onSelectionChange;
  useEffect(() => {
    selectionListener.current?.(family, selectedTemplateId);
  }, [family, selectedTemplateId]);
  const subject = editing?.subject ?? filled.subject;
  const body = editing?.body ?? filled.body;
  const remaining = templateFields(`${subject}\n${body}`).filter((field) => field.startsWith('[['));
  // The server's rule: [[detail]], {{token}} and [Placeholder] slots all block saving.
  const unfinished = hasLetterPlaceholders(`${subject}\n${body}`);
  const chars = body.length;
  const overLimit = selected?.limit !== undefined && chars > selected.limit;

  const edit = (patch: Partial<Omit<Draft, 'templateId'>>) => {
    if (!selected) return;
    setDraft({ templateId: selected.id, subject, body, ...patch });
  };

  const choose = (id: string) => {
    setSelectedId(id);
    setView('edit');
    setCopied(false);
    setSaveError(null);
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1023px)').matches) {
      window.requestAnimationFrame(() =>
        editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      );
    }
  };

  const pickSource = (id: string) => {
    setSourceId(id);
    const source = sources.find((item) => item.id === id);
    if (source) setContext((prev) => ({ ...prev, role: source.role, company: source.company }));
  };

  const copy = async () => {
    const text = subject ? `Subject: ${subject}\n\n${body}` : body;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast('Could not copy — select the text and copy it instead.', 'bad');
    }
  };

  const saveLimit =
    selected?.family === 'cover_letter'
      ? overLimitMessage(body, LETTER_MAX_CHARS, 'letter')
      : overLimitMessage(body, ANSWER_MAX_CHARS, 'answer');
  const saveBlocker = unfinished ? unfinishedTemplateMessage(`${subject}\n${body}`) : saveLimit;

  const save = async () => {
    if (!selected || saveBlocker || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (selected.family === 'cover_letter') {
        await createCoverLetter({
          title: context.company ? `${selected.title} — ${context.company}` : selected.title,
          ...(context.role ? { jobTitle: context.role } : {}),
          ...(context.company ? { jobCompany: context.company } : {}),
          body,
          ...(selected.tone ? { tone: selected.tone } : {}),
        });
        toast('Saved to your cover letters', 'good');
      } else {
        await createAnswer({
          category: selected.answerCategory ?? 'general',
          question: selected.title,
          answer: body,
        });
        toast('Saved to your answer library', 'good');
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const saveLabel =
    selected?.family === 'cover_letter'
      ? 'Save as cover letter'
      : selected?.family === 'answer'
        ? 'Save to answers'
        : null;
  const savedPath =
    selected?.family === 'cover_letter' ? JOBS_PATHS.applyCoverLetters : JOBS_PATHS.applyProfile;
  const isEmail = selected?.kind === 'email' || !!selected?.subject;
  const contactEmail = context.contactEmail;
  const mail = useMemo(
    () => (isEmail ? mailtoLink({ to: contactEmail, subject, body }) : null),
    [body, contactEmail, isEmail, subject],
  );

  const pickFamily = (id: FamilyFilter) => {
    setFamily(id);
    setSelectedId(null);
  };
  const chip = (id: FamilyFilter, label: string, count: number, Icon: FamilyIcon) => (
    <button
      key={id}
      type="button"
      onClick={() => pickFamily(id)}
      aria-pressed={family === id}
      className={cn(
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
        family === id
          ? 'bg-[var(--jobs-muted-fill)] text-ink'
          : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
      <span className="tabular-nums text-ink3">{count}</span>
    </button>
  );
  const families: { id: FamilyFilter; label: string; count: number; Icon: FamilyIcon }[] = [
    ...(suggested.length > 0
      ? [{ id: 'suggested' as const, label: 'Suggested', count: suggested.length, Icon: Sparkles }]
      : []),
    ...TEMPLATE_FAMILIES.map((meta) => ({
      id: meta.id,
      label: meta.label,
      count: familyCounts.get(meta.id) ?? 0,
      Icon: TEMPLATE_FAMILY_ICONS[meta.id],
    })),
    { id: 'all', label: 'All', count: library.length, Icon: ListChecks },
  ];
  const activeFamily = families.find((item) => item.id === family) ?? families[0]!;
  const search = (
    <label htmlFor={searchId} className="relative block w-full min-w-0 sm:w-56">
      <span className="sr-only">Search templates</span>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
        aria-hidden
      />
      <input
        id={searchId}
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelectedId(null);
        }}
        placeholder="Search templates"
        className={cn(APPLY_INPUT, 'h-8 pl-8')}
      />
    </label>
  );
  const HeroIcon = selected ? TEMPLATE_FAMILY_ICONS[selected.family] : null;
  const contextSummary = [context.role, context.company, context.contact, context.myName]
    .map((value) => value?.trim())
    .filter(Boolean)
    .join(' · ');
  const hasContext = Boolean(context.role || context.company || context.contact || context.myName);
  const downloadTxt = () => {
    if (!selected) return;
    try {
      const text = subject ? `Subject: ${subject}\n\n${body}` : body;
      triggerDownload(
        new Blob([text], { type: 'text/plain;charset=utf-8' }),
        `${selected.id.replace(/[^\w-]+/g, '-') || 'template'}.txt`,
      );
    } catch {
      toast('Could not download file.', 'bad');
    }
  };

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <WritingKitToolbar
        fallback={
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <div
              role="group"
              aria-label="Template families"
              className="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1 pb-1 lg:flex-wrap lg:overflow-visible lg:pb-0"
            >
              {families.map((item) => chip(item.id, item.label, item.count, item.Icon))}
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
          icon={Layers}
          width={280}
        >
          {(close) => (
            <DropdownList ariaLabel="Template families">
              {families.map((item) => {
                const Icon = item.Icon;
                const selected = item.id === family;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-option
                    aria-pressed={selected}
                    onClick={() => {
                      pickFamily(item.id);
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

      <div
        className={cn(
          'grid min-h-0 items-start gap-3',
          compact
            ? 'lg:grid-cols-[minmax(14rem,17rem)_minmax(0,1fr)]'
            : 'lg:grid-cols-[minmax(15rem,18rem)_minmax(0,1fr)]',
        )}
      >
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
                  type="button"
                  className="rounded-sm font-medium text-ink2 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                  onClick={() => {
                    setQuery('');
                    if (!query.trim()) pickFamily('all');
                    else setSelectedId(null);
                  }}
                >
                  {query.trim() ? 'Clear search' : 'Show all templates'}
                </button>
              ) : null}
            </li>
          ) : (
            visible.map((template) => {
              const Icon = TEMPLATE_FAMILY_ICONS[template.family];
              const active = template.id === selected?.id;
              return (
                <li key={template.id}>
                  <button
                    type="button"
                    onClick={() => choose(template.id)}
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

        <div
          ref={editorRef}
          className="jobs-card flex min-w-0 scroll-mt-16 flex-col overflow-hidden p-0"
          aria-label="Template editor"
          role="region"
        >
          {!selected ? (
            <p className="py-6 text-center text-[length:var(--fs-xs)] text-ink3">
              Pick a template to start a draft.
            </p>
          ) : (
            <>
              <header className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-[var(--jobs-hairline)] px-4 py-3">
                {HeroIcon ? (
                  <HeroIcon className="mt-1 size-3.5 shrink-0 text-ink3" aria-hidden />
                ) : null}
                <div className="min-w-[min(100%,14rem)] flex-1">
                  <h3 className="text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink">
                    {selected.title}
                  </h3>
                  <p
                    title={selected.description}
                    className="mt-0.5 flex min-w-0 items-center gap-x-1.5 text-[12px] text-ink3"
                  >
                    <span className={cn(APPLY_CHIP, 'shrink-0')}>
                      {TEMPLATE_KIND_LABELS[selected.kind]}
                    </span>
                    {(selected.when ?? selected.group) ? (
                      <span className="shrink-0 whitespace-nowrap">
                        {selected.when ?? selected.group}
                      </span>
                    ) : null}
                    <span className="min-w-0 truncate max-sm:hidden">
                      {selected.when || selected.group ? '· ' : ''}
                      {selected.description}
                    </span>
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {/* Three columns show the preview beside the draft; narrower, one at a time. */}
                  <div className={compact ? 'contents' : 'contents xl:hidden'}>
                    <JobsSegmented
                      label="Draft view"
                      size="sm"
                      value={view}
                      options={VIEW_OPTIONS}
                      onChange={setView}
                    />
                  </div>
                  <MoreMenu label="More draft actions" iconOnly>
                    {(close) => (
                      <>
                        {mail ? (
                          <MenuItem
                            icon={Mail}
                            label="Open in email"
                            hint={
                              mail.truncated
                                ? 'Too long for an email link: starts a shortened copy'
                                : 'Subject and draft in your mail app'
                            }
                            href={mail.href}
                            close={close}
                          />
                        ) : null}
                        <MenuItem
                          icon={Download}
                          label="Download .txt"
                          hint="Plain text with the subject line"
                          close={close}
                          onClick={downloadTxt}
                        />
                        {editing ? (
                          <MenuItem
                            icon={RotateCcw}
                            label="Reset"
                            hint="Discard edits and refill from the template"
                            close={close}
                            onClick={() => setDraft(null)}
                          />
                        ) : null}
                      </>
                    )}
                  </MoreMenu>
                  {canSave && saveLabel && (
                    <button
                      type="button"
                      onClick={() => void save()}
                      disabled={Boolean(saveBlocker) || saving}
                      {...(saveBlocker ? { 'aria-describedby': `${searchId}-save-hint` } : {})}
                      className={APPLY_BTN_SECONDARY}
                    >
                      {saving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Save className="h-3.5 w-3.5" aria-hidden />
                      )}
                      {saveLabel}
                    </button>
                  )}
                  <button type="button" onClick={() => void copy()} className={APPLY_BTN_PRIMARY}>
                    {copied ? (
                      <Check className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </header>

              <div
                className={cn(
                  'grid min-w-0',
                  !compact && 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]',
                )}
              >
                <div
                  className={cn(
                    'flex min-w-0 flex-col gap-3 p-4',
                    view === 'preview' && (compact ? 'hidden' : 'max-xl:hidden'),
                  )}
                >
                  <details
                    open={fillOpen}
                    onToggle={(event) => setFillOpen(event.currentTarget.open)}
                    className="group rounded-lg border border-[var(--jobs-hairline)]"
                  >
                    <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-1.5 text-[length:var(--fs-xs)] transition-colors hover:bg-[var(--jobs-muted-fill)] [&::-webkit-details-marker]:hidden">
                      <UserRound className="size-3.5 shrink-0 text-ink3" aria-hidden />
                      <span className="shrink-0 font-medium text-ink">Fill in</span>
                      <span className="min-w-0 flex-1 truncate text-ink3">
                        {contextSummary ||
                          (sources.length > 0
                            ? 'Pick a tracked role or type the names'
                            : 'Role, company and names')}
                      </span>
                      <ChevronDown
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
                            onChange={(event) => pickSource(event.target.value)}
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
                          [
                            'contact',
                            selected.family === 'hiring' ? 'Candidate name' : 'Recipient name',
                          ],
                          ['myName', 'Your name'],
                        ] as const
                      ).map(([key, label]) => (
                        <label key={key}>
                          <span className={APPLY_LABEL}>{label}</span>
                          <input
                            value={context[key] ?? ''}
                            onChange={(event) =>
                              setContext((prev) => ({ ...prev, [key]: event.target.value }))
                            }
                            className={cn(APPLY_INPUT, 'mt-1')}
                            autoComplete="off"
                          />
                        </label>
                      ))}
                      {hasContext ? (
                        <button
                          type="button"
                          data-testid="template-clear-context"
                          onClick={() => {
                            setSourceId('');
                            setContext((prev) => ({
                              ...prev,
                              role: '',
                              company: '',
                              contact: '',
                            }));
                          }}
                          className="justify-self-start rounded-sm text-[12px] font-medium text-ink3 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] sm:col-span-2"
                        >
                          Clear role &amp; recipient
                        </button>
                      ) : null}
                    </fieldset>
                  </details>

                  {selected.subject !== undefined && (
                    <label>
                      <span className={APPLY_LABEL}>Subject</span>
                      <input
                        value={subject}
                        onChange={(event) => edit({ subject: event.target.value })}
                        className={cn(APPLY_INPUT, 'mt-1 font-medium')}
                      />
                    </label>
                  )}
                  <label>
                    <span className={APPLY_LABEL}>Draft</span>
                    <textarea
                      value={body}
                      onChange={(event) => edit({ body: event.target.value })}
                      rows={compact ? 10 : 13}
                      className={cn(APPLY_TEXTAREA, 'mt-1 min-h-48 resize-y font-[inherit]')}
                    />
                  </label>
                  <p
                    className={cn(
                      '-mt-1.5 text-[12px] tabular-nums',
                      overLimit ? 'font-semibold text-bad' : 'text-ink3',
                    )}
                    aria-live="polite"
                  >
                    {wordCount(body).toLocaleString()} {wordCount(body) === 1 ? 'word' : 'words'} ·{' '}
                    {chars.toLocaleString()}
                    {selected.limit !== undefined ? ` / ${selected.limit}` : ''} characters
                    {remaining.length > 0 &&
                      ` · ${remaining.length} ${remaining.length === 1 ? 'detail' : 'details'} to finish`}
                  </p>

                  <TemplateFieldGuide value={body} onChange={(value) => edit({ body: value })} />

                  {mail?.truncated && (
                    <p className="text-[length:var(--fs-2xs)] font-medium text-warn">
                      This draft is too long for an email link, so “Open in email” starts a
                      shortened copy. Use Copy to paste the full text.
                    </p>
                  )}
                  {canSave && saveLabel && (saveError || saveBlocker) ? (
                    <p
                      id={`${searchId}-save-hint`}
                      {...(saveError ? { role: 'alert' } : {})}
                      className={cn(
                        'text-[length:var(--fs-2xs)]',
                        saveError ? 'font-medium text-bad' : 'text-ink3',
                        // The [[detail]] guide above already says what is left to fill.
                        !saveError && remaining.length > 0 && 'sr-only',
                      )}
                    >
                      {saveError ?? saveBlocker}
                    </p>
                  ) : null}
                  {canSave && saveLabel && (
                    <p className="text-[length:var(--fs-2xs)] text-ink3">
                      Saved drafts appear in{' '}
                      <Link
                        to={savedPath}
                        onClick={guardUnsavedLinkClick}
                        className="font-medium text-ink2 hover:text-ink hover:underline"
                      >
                        {selected.family === 'cover_letter' ? 'Cover letters' : 'Profile & answers'}
                      </Link>
                      .
                    </p>
                  )}
                </div>

                <TemplatePreview
                  className={cn(
                    view === 'edit' && (compact ? 'hidden' : 'max-xl:hidden'),
                    !compact && 'xl:border-l',
                  )}
                  isEmail={isEmail}
                  to={[context.contact?.trim(), contactEmail ? `<${contactEmail}>` : '']
                    .filter(Boolean)
                    .join(' ')}
                  subject={subject}
                  body={body}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const VIEW_OPTIONS = [
  { id: 'edit', label: 'Edit', icon: PenLine },
  { id: 'preview', label: 'Preview', icon: Eye },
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
function TemplatePreview({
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
