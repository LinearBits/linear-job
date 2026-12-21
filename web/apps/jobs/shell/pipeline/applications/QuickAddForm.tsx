import { useEffect, useId, useRef, useState } from 'react';
import { BadgeCheck, Bookmark, Link2, Plus, Send, Sparkles } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { PipelineDialog } from '../PipelineDialog';
import {
  companyFromUrl,
  linearBitsJobId,
  parseHttpUrl,
  type ApplicationUrlInput,
} from './applicationsByUrlApi';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { AlreadyTracked, alreadyTrackedText } from './AlreadyTracked';
import { createManualApplication, type TrackedJob } from './manualApplicationsApi';
import {
  EMPTY_MANUAL_LEAD,
  EntryModeToggle,
  FIELD,
  LABEL,
  ManualLeadFields,
  manualLeadPayload,
  type QuickAddEntryMode,
} from './ManualLeadFields';
import type { AddJobOptions, PipelineMutationResult } from './usePipelineApplications';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { recommendResumes } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { dispatchAIApply, formatDispatchToast } from '@jobs/shell/apply/ai-apply/aiApplyActions';
import { queueSkipReason } from '@jobs/shell/apply/ai-apply/aiApplyReasonCopy';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { useDailyJobsLeft } from '@jobs/hooks/useDailyJobsLeft';
import { useUnlimitedJobsUpgrade } from '@jobs/hooks/useUpgradeCheckout';

const STAGES = [
  { value: 'saved', label: 'Saved', icon: Bookmark },
  { value: 'applied', label: 'Applied', icon: Send },
  { value: 'ai_apply', label: 'Import & AI Apply', icon: Sparkles },
] as const;

type QuickAddMode = (typeof STAGES)[number]['value'];

/**
 * Paste a link to add an application. Our own job links resolve to the catalog
 * posting; any other careers-site link becomes a captured application once the
 * role and company are confirmed. Supports picking/auto-matching a résumé
 * version and queuing AI Apply directly on import.
 */
export function QuickAddDialog({
  onAddJob,
  onAddUrl,
  onDone,
  onClose,
  resumes: initialResumes,
  canAIApply = false,
  signedIn = false,
}: {
  onAddJob: (jobId: string, options?: AddJobOptions) => Promise<PipelineMutationResult>;
  onAddUrl: (input: ApplicationUrlInput) => Promise<PipelineMutationResult>;
  /** `info` when nothing new was added (the role was already on the tracker). */
  onDone: (message: string, tone?: 'good' | 'info') => void;
  onClose: () => void;
  resumes?: readonly ResumeSummary[];
  canAIApply?: boolean;
  signedIn?: boolean;
}) {
  const id = useId();
  const linkRef = useRef<HTMLInputElement>(null);
  const companion = useCompanionBridge();
  const jobsLeft = useDailyJobsLeft(signedIn);
  const upgrade = useUnlimitedJobsUpgrade();
  const [resumes, setResumes] = useState<readonly ResumeSummary[]>(initialResumes ?? []);
  const matchRequest = useRef(0);
  const autoPicked = useRef(false);
  const [entryMode, setEntryMode] = useState<QuickAddEntryMode>('link');
  const [link, setLink] = useState('');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [lead, setLead] = useState(EMPTY_MANUAL_LEAD);
  const [resumeId, setResumeId] = useState('');
  const [recommendHint, setRecommendHint] = useState('');
  const [recommending, setRecommending] = useState(false);
  const [mode, setMode] = useState<QuickAddMode>('saved');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tracked, setTracked] = useState<TrackedJob | null>(null);
  const guessRef = useRef('');

  useEffect(() => linkRef.current?.focus(), []);

  const jobId = linearBitsJobId(link);
  const external = jobId && entryMode === 'link' ? null : parseHttpUrl(link);
  const loadResumes =
    signedIn && entryMode === 'link' && Boolean(jobId || external) && !resumes.length;
  useEffect(() => {
    if (!loadResumes) return;
    let live = true;
    void listResumesResult()
      .then((result) => {
        if (live && result.ok) setResumes(result.data);
      })
      .catch(() => {
        // Auto-pick can still populate the list from its recommendations.
      });
    return () => {
      live = false;
    };
  }, [loadResumes]);

  // A recommendation belongs to the posting that was ranked. Never let it
  // replace a later manual choice or carry over to another job.
  useEffect(() => {
    ++matchRequest.current;
    setRecommending(false);
    setRecommendHint('');
    autoPicked.current = false;
    setResumeId('');
  }, [link, entryMode]);

  const cancelMatch = () => {
    ++matchRequest.current;
    setRecommending(false);
    if (autoPicked.current) setResumeId('');
    autoPicked.current = false;
    setRecommendHint('');
  };

  const loadAndMatchResumes = async () => {
    if (recommending) return;
    const request = ++matchRequest.current;
    setRecommending(true);
    setRecommendHint('');
    try {
      // Hidden fields from a previously pasted URL must not override the
      // catalog job's own title, company or description.
      const res = await recommendResumes(
        jobId
          ? { jobId }
          : {
              ...(title.trim() ? { title: title.trim() } : {}),
              ...(company.trim() ? { company: company.trim() } : {}),
              ...(description.trim() ? { description: description.trim() } : {}),
            },
      );
      if (request !== matchRequest.current) return;
      const top = res.recommendations[0];
      if (top) {
        setResumes((current) =>
          current.some((r) => r.id === top.resumeId)
            ? current
            : [
                ...current,
                ...res.recommendations
                  .filter((r) => !current.some((existing) => existing.id === r.resumeId))
                  .map((r) => ({ id: r.resumeId, title: r.title }) as ResumeSummary),
              ],
        );
        autoPicked.current = true;
        setResumeId(top.resumeId);
        const rolePart = top.roleName ? ` (${top.roleName})` : '';
        const scorePart = top.score > 0 ? ` · ${top.score}% fit` : '';
        setRecommendHint(`Picked ${top.title}${rolePart}${scorePart}`);
      } else {
        setRecommendHint('No résumé recommendation is available for this posting.');
      }
    } catch {
      if (request === matchRequest.current) setRecommendHint('Could not rank résumés right now.');
    } finally {
      if (request === matchRequest.current) setRecommending(false);
    }
  };

  // A manual lead has no posting for AI Apply to open.
  const visibleStages = canAIApply && entryMode === 'link' ? STAGES : STAGES.slice(0, 2);
  const aiApply = mode === 'ai_apply' && visibleStages.length === 3;

  const onLinkChange = (value: string) => {
    setLink(value);
    const url = linearBitsJobId(value) ? null : parseHttpUrl(value);
    // Seed the company from the host, but never overwrite what the user typed.
    if (url && (!company || company === guessRef.current)) {
      guessRef.current = companyFromUrl(url);
      setCompany(guessRef.current);
    }
  };

  const manualLinkInvalid = entryMode === 'manual' && Boolean(link.trim()) && !external;
  const missing =
    entryMode === 'manual' || (external && !jobId)
      ? [
          !title.trim() ? 'the role' : null,
          !company.trim() ? 'the company' : null,
          manualLinkInvalid ? 'a full posting link (https://…)' : null,
        ].filter(Boolean)
      : [];
  const ready =
    entryMode === 'manual'
      ? missing.length === 0
      : Boolean(jobId) || Boolean(external && title.trim() && company.trim());

  const submit = async (separate = false) => {
    if (!ready || busy || recommending) return;
    setBusy(true);
    setError(null);
    setTracked(null);
    const targetStatus: 'saved' | 'applied' = mode === 'applied' ? 'applied' : 'saved';

    if (entryMode === 'manual') {
      const url = external?.toString();
      const res = await createManualApplication({
        title: title.trim(),
        company: company.trim(),
        ...(location.trim() ? { location: location.trim() } : {}),
        ...(url ? { url } : {}),
        status: targetStatus,
        ...manualLeadPayload(lead),
        ...(separate ? { separate } : {}),
      });
      setBusy(false);
      if (!res.ok) {
        if (res.tracked) setTracked(res.tracked);
        else setError(res.error);
        return;
      }
      onDone(`Added ${title.trim()} at ${company.trim()} to ${statusLabel(targetStatus)}.`, 'good');
      return;
    }

    const result = jobId
      ? await onAddJob(jobId, { status: targetStatus, ...(resumeId ? { resumeId } : {}) })
      : await onAddUrl({
          url: external!.toString(),
          title: title.trim(),
          company: company.trim(),
          ...(location.trim() ? { location: location.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(resumeId ? { resumeId } : {}),
          status: targetStatus,
        });
    if (!result.ok) {
      setBusy(false);
      setError(result.error);
      return;
    }
    if (aiApply) {
      try {
        const dispatch = await dispatchAIApply({
          ...(result.application?.id
            ? { applicationIds: [result.application.id] }
            : jobId
              ? { jobIds: [jobId] }
              : {}),
          ...(resumeId ? { resumeId } : {}),
          autoEnableIfPaused: true,
          bridge: companion,
        });
        setBusy(false);
        if (dispatch.queued.length > 0) {
          onDone(formatDispatchToast(dispatch).text, 'good');
          return;
        }
        const skipReason = dispatch.skipped[0]?.reason;
        onDone(
          skipReason
            ? `Saved to pipeline. AI Apply skipped: ${queueSkipReason(skipReason)}.`
            : 'Saved to pipeline.',
          'info',
        );
        return;
      } catch (err) {
        setBusy(false);
        setError(
          err instanceof Error
            ? `Saved to pipeline, but AI Apply failed: ${err.message}`
            : 'Saved to pipeline, but AI Apply could not queue it.',
        );
        return;
      }
    }
    setBusy(false);
    // A tracked role only moves forward: say whether this moved it or left it where it was.
    const stage = statusLabel(result.status ?? targetStatus);
    if (result.created === false) {
      if (result.previous && result.status && result.previous !== result.status) {
        onDone(`Moved to ${stage}.`, 'good');
        return;
      }
      onDone(
        result.application
          ? alreadyTrackedText(result.application)
          : `Already in your pipeline: ${stage}.`,
        'info',
      );
      return;
    }
    onDone(`Added to ${stage}.`, 'good');
  };

  const save = (separate = false) =>
    void submit(separate).catch(() => {
      setBusy(false);
      setError('Could not confirm the save. Check your pipeline before trying again.');
    });

  const stagePicker = (
    <fieldset className="grid gap-1.5">
      <legend className={cn(LABEL, 'mb-1.5')}>Stage</legend>
      <div className={cn('grid gap-2', visibleStages.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
        {visibleStages.map((option) => (
          <label
            key={option.value}
            className={cn(
              'flex h-10 cursor-pointer items-center gap-1.5 rounded-theme border px-2.5 text-[length:var(--fs-xs)] transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--jh-glow)]',
              mode === option.value
                ? 'border-edge2 bg-panel2 font-medium text-ink'
                : 'border-edge text-ink2 hover:border-edge2',
            )}
          >
            <input
              type="radio"
              name={`${id}-status`}
              value={option.value}
              checked={mode === option.value}
              onChange={() => setMode(option.value)}
              className="sr-only"
            />
            <option.icon className="h-3.5 w-3.5 shrink-0 text-ink2" aria-hidden />
            <span className="truncate">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );

  const resumePicker =
    signedIn || resumes.length > 0 ? (
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${id}-resume`} className={LABEL}>
            Résumé version
          </label>
          <button
            type="button"
            disabled={recommending || (!title.trim() && !description.trim() && !jobId)}
            onClick={() => void loadAndMatchResumes()}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3" aria-hidden />
            {recommending ? 'Matching…' : 'Auto-pick best fit'}
          </button>
        </div>
        {resumes.length > 0 ? (
          <select
            id={`${id}-resume`}
            value={resumeId}
            onChange={(e) => {
              cancelMatch();
              setResumeId(e.target.value);
            }}
            className={FIELD}
          >
            <option value="">Auto-match best résumé</option>
            {resumes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title || r.originalFilename || 'Résumé'}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-[11px] text-ink3">
            The best-matching résumé is selected automatically on import, or click “Auto-pick best
            fit” to preview and override.
          </p>
        )}
        {recommendHint ? <p className="text-[11px] text-good">{recommendHint}</p> : null}
      </div>
    ) : null;

  return (
    <PipelineDialog
      title="Add application"
      description="Paste a posting link from LinearBits or any careers site."
      icon={Plus}
      onClose={onClose}
    >
      <form
        onChange={() => setTracked(null)}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
        aria-label="Add an application from a link"
      >
        <div className="jobs-dialog__body grid gap-3">
          {signedIn ? (
            <EntryModeToggle
              value={entryMode}
              onChange={(next) => {
                if (next === 'manual' && mode === 'ai_apply') setMode('saved');
                setEntryMode(next);
                setError(null);
              }}
            />
          ) : null}

          {entryMode === 'manual' ? (
            <>
              <ManualLeadFields
                title={title}
                company={company}
                location={location}
                link={link}
                onTitle={setTitle}
                onCompany={setCompany}
                onLocation={setLocation}
                onLink={setLink}
                draft={lead}
                onDraft={setLead}
              />
              {stagePicker}
            </>
          ) : (
            <>
              <div className="grid gap-1.5">
                <label htmlFor={`${id}-link`} className={LABEL}>
                  Job link
                </label>
                <div className="relative">
                  <Link2
                    className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink3"
                    aria-hidden
                  />
                  <input
                    ref={linkRef}
                    id={`${id}-link`}
                    value={link}
                    onChange={(event) => onLinkChange(event.target.value)}
                    inputMode="url"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="https://careers.example.com/jobs/123"
                    className={`${FIELD} pl-8`}
                  />
                </div>
                {link.trim() && !jobId && !external ? (
                  <p className="text-[length:var(--fs-xs)] text-ink3">
                    Paste a full link, like https://…
                  </p>
                ) : null}
                {jobId ? (
                  <p className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-good">
                    <BadgeCheck className="h-3.5 w-3.5" aria-hidden />A LinearBits posting — it is
                    added with its full details.
                  </p>
                ) : null}
              </div>
              {jobId ? (
                <>
                  {resumePicker}
                  {stagePicker}
                </>
              ) : null}
              {external ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <label htmlFor={`${id}-title`} className={LABEL}>
                        Role
                      </label>
                      <input
                        id={`${id}-title`}
                        value={title}
                        onChange={(event) => {
                          cancelMatch();
                          setTitle(event.target.value);
                        }}
                        placeholder="e.g. Senior Backend Engineer"
                        className={FIELD}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <label htmlFor={`${id}-company`} className={LABEL}>
                        Company
                      </label>
                      <input
                        id={`${id}-company`}
                        value={company}
                        onChange={(event) => {
                          cancelMatch();
                          setCompany(event.target.value);
                        }}
                        className={FIELD}
                      />
                    </div>
                  </div>
                  <div className="grid gap-1.5">
                    <label htmlFor={`${id}-location`} className={LABEL}>
                      Location <span className="font-normal text-ink3">(optional)</span>
                    </label>
                    <input
                      id={`${id}-location`}
                      value={location}
                      onChange={(event) => setLocation(event.target.value)}
                      placeholder="e.g. Berlin, or Remote"
                      className={FIELD}
                    />
                  </div>
                  {resumePicker}
                  <details className="rounded-theme border border-edge bg-panel2/30 px-2.5 py-2">
                    <summary className="cursor-pointer text-[length:var(--fs-xs)] font-medium text-ink2">
                      Paste job description (optional — improves résumé auto-match &amp; tailoring)
                    </summary>
                    <textarea
                      rows={4}
                      value={description}
                      onChange={(e) => {
                        cancelMatch();
                        setDescription(e.target.value);
                      }}
                      placeholder="Paste key responsibilities and skills…"
                      className="mt-2 w-full rounded-theme border border-edge bg-panel p-2 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
                    />
                  </details>
                  {stagePicker}
                </>
              ) : null}
            </>
          )}
          {tracked ? (
            <AlreadyTracked
              tracked={tracked}
              busy={busy}
              onOpen={onClose}
              onAddSeparately={() => save(true)}
            />
          ) : null}
          {error ? (
            <Notice compact badge="Needs attention" badgeTone="warning" title={error} />
          ) : null}
        </div>
        {jobsLeft ? (
          <p className="px-4 pb-2 text-right text-[length:var(--fs-xs)] text-ink3">
            {jobsLeft.left} of {jobsLeft.limit} jobs left today.
            {upgrade ? (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    upgrade();
                  }}
                  className="font-medium text-accent hover:underline"
                >
                  Go unlimited with Pro
                </button>
              </>
            ) : null}
          </p>
        ) : null}
        {missing.length > 0 ? (
          <p
            id={`${id}-missing`}
            className="px-4 pb-2 text-right text-[length:var(--fs-xs)] text-ink3"
          >
            Add {missing.join(' and ')} to continue.
          </p>
        ) : null}
        <div className="jobs-dialog__foot">
          <Button variant="quiet" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!ready || recommending}
            loading={busy}
            aria-describedby={missing.length > 0 ? `${id}-missing` : undefined}
          >
            {aiApply ? (
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <Plus className="h-3.5 w-3.5" aria-hidden />
            )}
            {aiApply ? 'Import & AI Apply' : 'Add application'}
          </Button>
        </div>
      </form>
    </PipelineDialog>
  );
}
