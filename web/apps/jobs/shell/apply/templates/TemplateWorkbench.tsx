import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookmarkPlusIcon, DownloadIcon, MailIcon, PencilIcon } from 'lucide-react';
import type { TemplateValues } from '@linearbits/shared/templates';
import { useToast } from '@linearbits/shared/ui/toast';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { createAnswer, createCoverLetter } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
// Filter pills and their popovers (the pill's on-state and panel styles).
import '@jobs/shell/hub/shared/jobSearch.css';
import {
  ANSWER_MAX_CHARS,
  LETTER_MAX_CHARS,
  overLimitMessage,
  unfinishedTemplateMessage,
} from '../applyLimits';
import type { JobTemplate } from './jobTemplates';
import { isFamily, librarySections, type LibraryFilter } from './libraryFilters';
import { mailtoLink } from './mailtoLink';
import { SaveTemplateDialog, type TemplateSeed } from './SaveTemplateDialog';
import {
  LibraryFilterList,
  TemplateLibraryList,
  libraryFilterOptions,
} from './TemplateLibraryList';
import {
  LibraryToolbar,
  TrackedRolePicker,
  WriterHeader,
  type TemplateSource,
} from './TemplateWorkbenchParts';
import { useTemplateProfile } from './useTemplateProfile';
import { useWritingDraft, type WritingDraft, type WritingGap } from './useWritingDraft';
import { useWritingLibrary } from './useWritingLibrary';
import { contextValues, profileValues, type TemplateContext } from './writingContext';
import { WritingEditor, type WritingView } from './WritingEditor';

export type { LibraryFilter, TemplateSource };

/** What is open: a filter in the gallery, or one template in the writer. */
export interface WorkbenchView {
  readonly filter: LibraryFilter;
  readonly templateId: string | null;
}

const NO_CONTEXT: TemplateContext = {};
const NO_TEMPLATES: readonly JobTemplate[] = [];

/** What a tracked role fills. */
const PICKED_KEYS: ReadonlySet<string> = new Set(['role', 'company']);

/** The words given in the form. A choice or a yes/no is not a word in the text. */
function typedWords({ variables, values }: WritingDraft): TemplateValues {
  const isWord = (type: string | undefined) => !type || type === 'text' || type === 'url';
  return Object.fromEntries(
    variables.filter((item) => isWord(item.type)).map((item) => [item.key, values[item.key]]),
  );
}

/** "Job title, Reason and 3 more". */
function gapSummary(gaps: readonly WritingGap[]): string {
  const names = gaps.map((gap) => gap.label);
  if (names.length < 3) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

const SAVED_IN = {
  cover_letter: { path: JOBS_PATHS.applyCoverLetters, label: 'Cover letters' },
  answer: { path: JOBS_PATHS.applyProfile, label: 'Profile & answers' },
} as const;

/**
 * The writing library: find a template, fill in what changes, then copy, email
 * or save the text. The role, company and names come from the job and profile.
 */
export function TemplateWorkbench({
  view,
  onViewChange,
  context = NO_CONTEXT,
  sources = [],
  fits = NO_TEMPLATES,
  canSave,
}: {
  readonly view: WorkbenchView;
  readonly onViewChange: (view: WorkbenchView) => void;
  readonly context?: TemplateContext;
  readonly sources?: readonly TemplateSource[];
  /** Templates for the open application's stage. */
  readonly fits?: readonly JobTemplate[];
  readonly canSave: boolean;
}) {
  const library = useWritingLibrary();
  const profile = useTemplateProfile();
  const { push: toast } = useToast();
  const hintId = useId();
  const [query, setQuery] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [textView, setTextView] = useState<WritingView>('preview');
  const [seed, setSeed] = useState<TemplateSeed | null>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** The text as it was last copied or saved: it is safe to leave. */
  const [settled, setSettled] = useState<string | null>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const wantsFocus = useRef(false);

  const template = library.find(view.templateId);
  const templateId = template?.id ?? null;
  const { role: givenRole, company: givenCompany, contact, contactEmail, myName } = context;
  const source = sources.find((item) => item.id === sourceId);
  const role = source?.role ?? givenRole;
  const company = source?.company ?? givenCompany;
  const jobValues = useMemo(
    () => contextValues({ role, company, contact, myName }),
    [company, contact, myName, role],
  );
  const ownValues = useMemo(() => profileValues(profile), [profile]);
  const draft = useWritingDraft(template, {
    context: jobValues,
    profile: ownValues,
    salary: profile.salary,
    remembered: library.answers,
  });
  const { subject, body } = draft.text;
  const fullText = subject ? `Subject: ${subject}\n\n${body}` : body;
  useUnsavedGuard(Boolean(template) && draft.touched && fullText !== settled);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  useEffect(() => {
    if (!templateId || !wantsFocus.current) return;
    wantsFocus.current = false;
    headingRef.current?.focus();
  }, [templateId]);

  const open = (next: JobTemplate) => {
    wantsFocus.current = true;
    setTextView('preview');
    setCopied(false);
    setSaveError(null);
    onViewChange({ ...view, templateId: next.id });
  };

  const settle = () => {
    if (!template) return;
    setSettled(fullText);
    library.used(template, draft.values);
  };

  const warnOfGaps = (done: string) => {
    const left = draft.gaps.length;
    if (left > 0) {
      toast(`${done}, with ${left} ${left === 1 ? 'detail' : 'details'} still to fill in`, 'warn');
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fullText);
    } catch {
      toast('Could not copy. Select the text and copy it instead.', 'bad');
      return;
    }
    settle();
    setCopied(true);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
    warnOfGaps('Copied');
  };

  const download = () => {
    if (!template) return;
    try {
      triggerDownload(
        new Blob([fullText], { type: 'text/plain;charset=utf-8' }),
        `${template.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'template'}.txt`,
      );
      settle();
    } catch {
      toast('Could not download the file.', 'bad');
    }
  };

  const savedIn =
    template?.family === 'cover_letter' || template?.family === 'answer'
      ? SAVED_IN[template.family]
      : null;
  const isLetter = template?.family === 'cover_letter';
  const blocker =
    (!body.trim() ? 'Write a message before saving.' : null) ??
    unfinishedTemplateMessage(`${subject}\n${body}`) ??
    overLimitMessage(
      body,
      isLetter ? LETTER_MAX_CHARS : ANSWER_MAX_CHARS,
      isLetter ? 'letter' : 'answer',
    );

  const save = async () => {
    if (!template || blocker || saving || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    const jobTitle = draft.values['role'] || role;
    const jobCompany = draft.values['company'] || company;
    try {
      if (isLetter) {
        await createCoverLetter({
          title: jobCompany ? `${template.title} — ${jobCompany}` : template.title,
          ...(jobTitle ? { jobTitle } : {}),
          ...(jobCompany ? { jobCompany } : {}),
          body,
          ...(template.tone ? { tone: template.tone } : {}),
        });
        toast('Saved to your cover letters', 'good');
      } else {
        await createAnswer({
          category: template.answerCategory ?? 'general',
          question: template.title,
          answer: body,
        });
        toast('Saved to your answer library', 'good');
      }
      settle();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save. Try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const isEmail = template?.kind === 'email' || Boolean(template?.payload.subject);
  const mail = useMemo(
    () => (isEmail ? mailtoLink({ to: contactEmail, subject, body }) : null),
    [body, contactEmail, isEmail, subject],
  );

  const createNew = () => {
    setSeed({ family: isFamily(view.filter) ? view.filter : undefined });
  };

  const dialog = seed ? (
    <SaveTemplateDialog
      seed={seed}
      library={library}
      onClose={() => setSeed(null)}
      onSaved={(saved) => {
        if (!seed.editing) onViewChange({ filter: view.filter, templateId: saved.id });
      }}
    />
  ) : null;

  if (!template) {
    const options = libraryFilterOptions(library, fits);
    return (
      <div className="flex min-h-0 flex-col gap-3">
        <LibraryToolbar
          options={options}
          filter={view.filter}
          query={query}
          onFilter={(filter) => onViewChange({ filter, templateId: null })}
          onQuery={setQuery}
          onCreate={createNew}
        />
        {view.templateId ? (
          <p role="status" className="m-0 text-[13px] text-ink2">
            That template is not here. It may have been deleted.
          </p>
        ) : null}
        <div className="grid min-h-0 items-start gap-5 lg:grid-cols-[13.5rem_minmax(0,1fr)]">
          <LibraryFilterList
            options={options}
            active={view.filter}
            onPick={(filter) => onViewChange({ filter, templateId: null })}
            className="sticky top-3 max-lg:hidden"
          />
          <TemplateLibraryList
            sections={librarySections(view.filter, query, library, fits)}
            filter={view.filter}
            query={query}
            library={library}
            onFilter={(filter) => onViewChange({ filter, templateId: null })}
            onClearSearch={() => setQuery('')}
            onOpen={open}
            onEdit={(editing) => setSeed({ editing })}
            onCreate={createNew}
          />
        </div>
        {dialog}
      </div>
    );
  }

  return (
    <article className="jobs-card flex min-w-0 flex-col overflow-hidden p-0" aria-label="Writer">
      <WriterHeader
        template={template}
        headingRef={headingRef}
        starred={library.stars.has(template.id)}
        copied={copied}
        save={
          canSave && savedIn
            ? {
                label: isLetter ? 'Save as cover letter' : 'Save to answers',
                saving,
                blocker,
                hintId,
                onSave: () => void save(),
              }
            : null
        }
        onBack={() => onViewChange({ ...view, templateId: null })}
        onStar={() => library.star(template, !library.stars.has(template.id))}
        onCopy={() => void copy()}
        menu={
          <MoreMenu label="More draft actions" iconOnly>
            {(close) => (
              <>
                {mail ? (
                  <MenuItem
                    icon={MailIcon}
                    label="Open in email"
                    hint={
                      draft.gaps.length > 0
                        ? `Still to fill in: ${gapSummary(draft.gaps)}`
                        : mail.truncated
                          ? 'Too long for an email link, so it opens a shorter copy'
                          : 'Subject and text in your mail app'
                    }
                    href={mail.href}
                    close={close}
                    onClick={() => {
                      settle();
                      warnOfGaps('Opened in email');
                    }}
                  />
                ) : null}
                <MenuItem
                  icon={DownloadIcon}
                  label="Download .txt"
                  hint="Plain text with the subject line"
                  close={close}
                  onClick={download}
                />
                {template.own ? (
                  <MenuItem
                    icon={PencilIcon}
                    label="Edit template"
                    hint="Change its words and variables"
                    close={close}
                    opensDialog
                    onClick={() => setSeed({ editing: template })}
                  />
                ) : null}
                <MenuItem
                  icon={BookmarkPlusIcon}
                  label="Save as template"
                  hint={
                    draft.editedByHand
                      ? 'Keep your version to use again'
                      : 'Make your own version of this one'
                  }
                  close={close}
                  opensDialog
                  onClick={() =>
                    setSeed({
                      title: template.title,
                      family: template.family,
                      payload: draft.source,
                      variables: template.variables,
                      basedOn: template.own ? template.basedOn : template.id,
                      known: { ...ownValues, ...jobValues, ...typedWords(draft) },
                    })
                  }
                />
              </>
            )}
          </MoreMenu>
        }
      />
      <WritingEditor
        key={template.id}
        draft={draft}
        view={textView}
        onViewChange={setTextView}
        hasSubject={Boolean(template.payload.subject)}
        isEmail={isEmail}
        to={[contact?.trim(), contactEmail ? `<${contactEmail}>` : ''].filter(Boolean).join(' ')}
        limit={template.limit}
        above={
          sources.length > 0 && draft.variables.some((item) => PICKED_KEYS.has(item.key)) ? (
            <TrackedRolePicker
              sources={sources}
              value={sourceId}
              onPick={(id) => {
                setSourceId(id);
                for (const key of PICKED_KEYS) draft.resetValue(key);
              }}
            />
          ) : null
        }
        notes={
          <>
            {mail?.truncated ? (
              <p className="m-0 text-[12px] font-medium text-warn">
                This text is too long for an email link. “Open in email” starts a shorter copy, so
                use Copy to paste all of it.
              </p>
            ) : null}
            {canSave && savedIn ? (
              <p
                id={hintId}
                {...(saveError ? { role: 'alert' } : {})}
                className={`m-0 text-[12px] ${saveError ? 'font-medium text-bad' : 'text-ink3'}`}
              >
                {saveError ?? blocker ?? (
                  <>
                    Saved text appears in{' '}
                    <Link
                      to={savedIn.path}
                      className="font-medium text-ink2 hover:text-ink hover:underline"
                    >
                      {savedIn.label}
                    </Link>
                    .
                  </>
                )}
              </p>
            ) : null}
          </>
        }
      />
      {dialog}
    </article>
  );
}
