import { useId, useMemo, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link, useLocation } from 'react-router-dom';
import {
  FileTextIcon,
  Loader2Icon,
  MailIcon,
  PackagePlusIcon,
  SendIcon,
  SparklesIcon,
} from 'lucide-react';
import {
  DialogStepFooter,
  DialogStepTabs,
  dialogTabPanelProps,
  FormProgressPill,
  PillChoiceGroup,
  useDialogTabs,
  type DialogStepTabItem,
} from '@linearbits/design/ui/DialogStudio';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { PipelineDialog, PipelineDialogCancel } from '@jobs/shell/pipeline/PipelineDialog';
import { listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import { APPLY_INPUT, APPLY_LABEL, APPLY_TEXTAREA, idList } from '../applyUi';
import { createKit, type NewKitResult } from './kitsApi';
import { applicationPath, KitDocuments, kitHeading, kitPath } from './KitDocuments';

const MIN_POSTING = 80;
const MAX_POSTING = 20000;
const TONES = [
  { value: 'professional', label: 'Professional' },
  { value: 'enthusiastic', label: 'Enthusiastic' },
  { value: 'concise', label: 'Concise' },
  { value: 'formal', label: 'Formal' },
  { value: 'conversational', label: 'Conversational' },
] as const;

/**
 * A pasted job link as the server accepts it: http(s) with a dotted host. A
 * bare "jobs.example.com/123" gets https:// in front; anything else is null.
 */
function normalizeJobLink(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/\s/.test(trimmed)) return null;
  const candidate = /^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.')
      ? candidate
      : null;
  } catch {
    return null;
  }
}

/**
 * Paste a job description and get the whole kit: a tracked application with a
 * tailored résumé, a cover letter and a follow-up email.
 */
export function NewKitDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated?: (result: NewKitResult) => void;
}) {
  const ids = useId();
  const { pathname } = useLocation();
  const { queryClient } = useAppRuntime();
  const [linkTouched, setLinkTouched] = useState(false);
  const [resumeId, setResumeId] = useState('');
  const [posting, setPosting] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [company, setCompany] = useState('');
  const [jobUrl, setJobUrl] = useState('');
  const [instructions, setInstructions] = useState('');
  const [tone, setTone] = useState('professional');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<NewKitResult | null>(null);

  const resumesQuery = useQuery(
    {
      queryKey: ['jobs', 'apply', 'new-kit-resumes'],
      staleTime: 0,
      // A failed read is not "no résumés": it offers Retry instead of "Add a résumé first".
      queryFn: async () => {
        const res = await listResumesResult();
        if (!res.ok) throw new Error(res.error || 'Could not load your résumés.');
        return res.data;
      },
    },
    queryClient,
  );
  const resumes =
    resumesQuery.isPending || (resumesQuery.isFetching && resumesQuery.isError)
      ? null
      : resumesQuery.isError
        ? []
        : (resumesQuery.data ?? []);
  const resumesFailed = resumesQuery.isError && !resumesQuery.isFetching;
  const activeResumeId = resumeId || resumes?.[0]?.id || '';

  const length = posting.trim().length;
  const tooShort = length < MIN_POSTING;
  const jobLink = normalizeJobLink(jobUrl);
  const linkError =
    jobLink === null
      ? 'Enter the job link as a web address, like https://jobs.example.com/123.'
      : null;

  const tabIds = useMemo(() => ['posting', 'tailoring'] as const, []);
  const tabs = useDialogTabs(tabIds, { resetKey: Boolean(result) });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (jobLink === null) {
      setLinkTouched(true);
      tabs.setActiveTab('posting');
    }
    if (tooShort) tabs.setActiveTab('posting');
    if (busy || tooShort || !activeResumeId || jobLink === null) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createKit({
        resumeId: activeResumeId,
        jobDescription: posting.trim(),
        ...(jobTitle.trim() ? { jobTitle: jobTitle.trim() } : {}),
        ...(company.trim() ? { company: company.trim() } : {}),
        ...(jobLink ? { jobUrl: jobLink } : {}),
        ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
        tone,
      });
      setResult(created);
      onCreated?.(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build the kit. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const { kit, warnings } = result;
    const trackerPath = applicationPath(kit.applicationId);
    return (
      <PipelineDialog
        title="Your application kit"
        description={kitHeading(kit)}
        icon={PackagePlusIcon}
        hue="indigo"
        onClose={onClose}
        className="max-w-4xl"
        bodyClassName="grid min-h-0 gap-3"
        footer={
          <>
            {pathname === JOBS_PATHS.applyKits ? (
              <button tabIndex={0} type="button" onClick={onClose} className="jobs-btn-soft">
                Done
              </button>
            ) : (
              <Link to={kitPath(kit.applicationId)} onClick={onClose} className="jobs-btn-soft">
                All kits
              </Link>
            )}
            <Link to={trackerPath} onClick={onClose} className="jobs-btn-hue">
              Open in tracker
            </Link>
          </>
        }
      >
        {warnings.length ? (
          <ul className="grid gap-1 rounded-lg border border-[color-mix(in_oklab,var(--warn)_30%,transparent)] bg-[color-mix(in_oklab,var(--warn)_8%,transparent)] px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}
        <KitDocuments kit={kit} columns />
      </PipelineDialog>
    );
  }

  const linkInvalid = linkTouched && linkError;
  const typed = [posting, jobTitle, company, jobUrl, instructions].some((text) => text.trim());
  const readySteps = (tooShort ? 0 : 1) + (activeResumeId ? 1 : 0);
  const selectedResume = resumes?.find((r) => r.id === activeResumeId);
  const stepTabItems: readonly DialogStepTabItem<'posting' | 'tailoring'>[] = [
    {
      id: 'posting',
      label: 'Job Posting',
      description: linkInvalid
        ? 'Invalid link'
        : tooShort
          ? length > 0
            ? `${MIN_POSTING - length} chars left`
            : 'Paste posting'
          : `${length.toLocaleString()} chars`,
      status: linkInvalid ? 'error' : !tooShort ? 'complete' : 'pending',
    },
    {
      id: 'tailoring',
      label: 'Résumé & Tailoring',
      description: resumesFailed
        ? 'Load failed'
        : selectedResume
          ? selectedResume.title || 'Untitled résumé'
          : resumes === null
            ? 'Loading…'
            : 'Add a résumé',
      status: resumesFailed ? 'error' : activeResumeId ? 'complete' : 'pending',
    },
  ];
  const canBuild = !tooShort && Boolean(activeResumeId);

  return (
    <PipelineDialog
      title="New application kit"
      description="Paste a job description; get a tracked application with a tailored résumé, a cover letter and a follow-up."
      icon={PackagePlusIcon}
      hue="indigo"
      loading={busy || resumesQuery.isFetching}
      onClose={onClose}
      onSubmitShortcut={() => {
        if (!busy && canBuild && jobLink !== null) {
          void submit({ preventDefault: () => undefined } as FormEvent);
        }
      }}
      dirty={!busy && typed}
      discardBody="What you entered for this kit has not been used yet."
      scrollResetKey={tabs.activeTab}
      shortcutHint={null}
      padded
      tabs={
        <DialogStepTabs
          idPrefix={ids}
          aria-label="Application kit sections"
          items={stepTabItems}
          value={tabs.activeTab}
          onChange={tabs.setActiveTab}
        />
      }
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <DialogStepFooter
            stepIndex={tabs.stepIndex}
            stepCount={tabs.stepCount}
            nextStepLabel={tabs.nextTabId === 'tailoring' ? 'Résumé & Tailoring' : undefined}
            onBack={tabs.goBack}
            onNext={tabs.goNext}
            cancel={<PipelineDialogCancel />}
            leading={
              <FormProgressPill
                completed={readySteps}
                total={2}
                nextLabel={
                  tooShort ? 'Job description (80+ chars)' : !activeResumeId ? 'Résumé' : undefined
                }
              />
            }
            formId={`${ids}-form`}
            submitLabel="Build kit"
            submittingLabel="Building your kit…"
            submitIcon={<SparklesIcon className="size-3.5" aria-hidden />}
            submitDisabled={!canBuild}
            submitting={busy}
            allowEarlySubmit={canBuild}
          />
        </div>
      }
      className="max-w-3xl"
    >
      <form
        id={`${ids}-form`}
        className="flex min-h-0 flex-col gap-4"
        onSubmit={(e) => void submit(e)}
      >
          {error ? (
            <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
              {error}
            </p>
          ) : null}
          {tabs.activeTab === 'posting' ? (
            <div className="flex flex-col gap-3" {...dialogTabPanelProps(ids, 'posting')}>
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${ids}-posting`} className={APPLY_LABEL}>
                  Job description
                </label>
                <textarea
                  id={`${ids}-posting`}
                  required
                  rows={10}
                  maxLength={MAX_POSTING}
                  className={cn(APPLY_TEXTAREA, 'min-h-48 flex-1 resize-y')}
                  placeholder="Paste the whole posting: title, company, responsibilities and requirements."
                  value={posting}
                  onChange={(e) => setPosting(e.target.value)}
                  aria-describedby={`${ids}-posting-count`}
                />
                <span
                  id={`${ids}-posting-count`}
                  className={cn(
                    'text-[length:var(--fs-2xs)] tabular-nums',
                    tooShort && length > 0 ? 'text-bad' : 'text-ink3',
                  )}
                >
                  {tooShort
                    ? `${MIN_POSTING - length} more ${MIN_POSTING - length === 1 ? 'character' : 'characters'} to go`
                    : `${length.toLocaleString()} / ${MAX_POSTING.toLocaleString()} characters`}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1">
                  <label htmlFor={`${ids}-title`} className={APPLY_LABEL}>
                    Job title (optional)
                  </label>
                  <input
                    id={`${ids}-title`}
                    className={APPLY_INPUT}
                    placeholder="Read from the posting"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                  />
                </div>
                <div className="grid gap-1">
                  <label htmlFor={`${ids}-company`} className={APPLY_LABEL}>
                    Company (optional)
                  </label>
                  <input
                    id={`${ids}-company`}
                    className={APPLY_INPUT}
                    placeholder="Read from the posting"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                  />
                </div>
                <div className="grid gap-1 sm:col-span-2">
                  <label htmlFor={`${ids}-url`} className={APPLY_LABEL}>
                    Job link (optional)
                  </label>
                  <input
                    id={`${ids}-url`}
                    type="text"
                    inputMode="url"
                    autoComplete="url"
                    spellCheck={false}
                    className={APPLY_INPUT}
                    placeholder="https://"
                    value={jobUrl}
                    onChange={(e) => setJobUrl(e.target.value)}
                    onBlur={() => setLinkTouched(true)}
                    aria-invalid={linkInvalid ? true : undefined}
                    aria-describedby={idList(linkInvalid && `${ids}-url-error`)}
                  />
                  {linkInvalid ? (
                    <span id={`${ids}-url-error`} className="text-[length:var(--fs-2xs)] text-bad">
                      {linkError}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3" {...dialogTabPanelProps(ids, 'tailoring')}>
              <div className="grid min-w-0 gap-1">
                <label htmlFor={`${ids}-resume`} className={APPLY_LABEL}>
                  Résumé
                </label>
                {resumes === null ? (
                  <p className="flex h-9 items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3">
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                    Loading your résumés…
                  </p>
                ) : resumesFailed ? (
                  <p
                    role="alert"
                    className="flex min-h-9 flex-wrap items-center gap-x-2 text-[length:var(--fs-xs)] text-bad"
                  >
                    Could not load your résumés.
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => void resumesQuery.refetch()}
                      className="font-medium text-ink hover:underline"
                    >
                      Retry
                    </button>
                  </p>
                ) : resumes.length === 0 ? (
                  <p className="flex h-9 items-center text-[length:var(--fs-xs)] text-ink3">
                    <Link
                      to={JOBS_PATHS.resumes}
                      onClick={onClose}
                      className="font-medium text-[var(--jh-ink)] hover:underline"
                    >
                      Add a résumé first
                    </Link>
                  </p>
                ) : (
                  <select
                    id={`${ids}-resume`}
                    className={APPLY_INPUT}
                    value={activeResumeId}
                    onChange={(e) => setResumeId(e.target.value)}
                  >
                    {resumes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title || 'Untitled résumé'}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="grid gap-1.5">
                <span className={APPLY_LABEL}>Letter tone</span>
                <PillChoiceGroup
                  aria-label="Letter tone"
                  value={tone}
                  onChange={setTone}
                  options={TONES.map((t) => ({ value: t.value, label: t.label }))}
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor={`${ids}-notes`} className={APPLY_LABEL}>
                  Notes for the writer (optional)
                </label>
                <textarea
                  id={`${ids}-notes`}
                  rows={3}
                  maxLength={2000}
                  className={APPLY_TEXTAREA}
                  placeholder="What to stress or leave out, e.g. “lead with my payments work”."
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                />
              </div>
              <KitOutputs busy={busy} />
            </div>
          )}
      </form>
    </PipelineDialog>
  );
}

const KIT_OUTPUTS = [
  { icon: FileTextIcon, label: 'Tailored résumé', busy: 'Tailoring your résumé…' },
  { icon: MailIcon, label: 'Cover letter', busy: 'Writing the letter…' },
  { icon: SendIcon, label: 'Follow-up email', busy: 'Drafting the follow-up…' },
] as const;

/** What the kit holds, and while it builds, what is being written. */
function KitOutputs({ busy }: { busy: boolean }) {
  return (
    <div className="rounded-lg bg-[var(--jobs-muted-fill)] px-3 py-2.5">
      <p className="mb-1.5 text-[12px] font-medium text-ink3">
        {busy ? 'Building your kit' : 'You get'}
      </p>
      <ul className="grid gap-1.5" aria-busy={busy || undefined}>
        {KIT_OUTPUTS.map(({ icon: Icon, label, busy: busyLabel }) => (
          <li
            key={label}
            className="flex min-w-0 items-center gap-2 text-[length:var(--fs-xs)] text-ink2"
          >
            {busy ? (
              <Loader2Icon className="size-3.5 shrink-0 animate-spin text-ink3" aria-hidden />
            ) : (
              <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
            )}
            <span className="truncate">{busy ? busyLabel : label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
