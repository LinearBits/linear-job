import { useEffect, useId, useMemo, useRef, useState } from 'react';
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
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ListChecksIcon,
  Loader2Icon,
  MailIcon,
  RotateCcwIcon,
  SaveIcon,
  SparklesIcon,
} from 'lucide-react';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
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
import {
  TEMPLATE_FAMILY_ICONS,
  TemplateContextFields,
  TemplateFamilyToolbar,
  TemplateListPane,
  TemplatePreview,
  VIEW_OPTIONS,
  type FamilyFilter,
  type FamilyIcon,
  type TemplateSource,
} from './TemplateWorkbenchParts';

export type { FamilyFilter, FamilyIcon, TemplateSource };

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
  const families: { id: FamilyFilter; label: string; count: number; Icon: FamilyIcon }[] = [
    ...(suggested.length > 0
      ? [
          {
            id: 'suggested' as const,
            label: 'Suggested',
            count: suggested.length,
            Icon: SparklesIcon,
          },
        ]
      : []),
    ...TEMPLATE_FAMILIES.map((meta) => ({
      id: meta.id,
      label: meta.label,
      count: familyCounts.get(meta.id) ?? 0,
      Icon: TEMPLATE_FAMILY_ICONS[meta.id],
    })),
    { id: 'all', label: 'All', count: library.length, Icon: ListChecksIcon },
  ];
  const activeFamily = families.find((item) => item.id === family) ?? families[0]!;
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
      <TemplateFamilyToolbar
        families={families}
        family={family}
        activeFamily={activeFamily}
        searchId={searchId}
        query={query}
        onPickFamily={pickFamily}
        onQueryChange={(next) => {
          setQuery(next);
          setSelectedId(null);
        }}
      />

      <div
        className={cn(
          'grid min-h-0 items-start gap-3',
          compact
            ? 'lg:grid-cols-[minmax(14rem,17rem)_minmax(0,1fr)]'
            : 'lg:grid-cols-[minmax(15rem,18rem)_minmax(0,1fr)]',
        )}
      >
        <TemplateListPane
          visible={visible}
          selectedId={selected?.id}
          query={query}
          family={family}
          compact={compact}
          onChoose={choose}
          onClearFilter={() => {
            setQuery('');
            if (!query.trim()) pickFamily('all');
            else setSelectedId(null);
          }}
        />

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
                            icon={MailIcon}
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
                          icon={DownloadIcon}
                          label="Download .txt"
                          hint="Plain text with the subject line"
                          close={close}
                          onClick={downloadTxt}
                        />
                        {editing ? (
                          <MenuItem
                            icon={RotateCcwIcon}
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
                      tabIndex={0}
                      {...(saveBlocker ? { 'aria-describedby': `${searchId}-save-hint` } : {})}
                      className={APPLY_BTN_SECONDARY}
                    >
                      {saving ? (
                        <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <SaveIcon className="h-3.5 w-3.5" aria-hidden />
                      )}
                      {saveLabel}
                    </button>
                  )}
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => void copy()}
                    className={APPLY_BTN_PRIMARY}
                  >
                    {copied ? (
                      <CheckIcon className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <CopyIcon className="h-3.5 w-3.5" aria-hidden />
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
                  <TemplateContextFields
                    fillOpen={fillOpen}
                    onToggleOpen={setFillOpen}
                    context={context}
                    contextSummary={contextSummary}
                    hasContext={hasContext}
                    sources={sources}
                    sourceId={sourceId}
                    selectedFamily={selected.family}
                    onPickSource={pickSource}
                    onContextChange={(key, value) =>
                      setContext((prev) => ({ ...prev, [key]: value }))
                    }
                    onClearContext={() => {
                      setSourceId('');
                      setContext((prev) => ({
                        ...prev,
                        role: '',
                        company: '',
                        contact: '',
                      }));
                    }}
                  />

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
