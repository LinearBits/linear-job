import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { BadgeCheckIcon, Link2Icon, PlusIcon, SparklesIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { DialogShortcutHint } from '@linearbits/design/ui/DialogStudio';
import { PipelineDialog, PipelineDialogCancel } from '../PipelineDialog';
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
  FIELD,
  LABEL,
  ManualLeadFields,
  manualLeadPayload,
  type QuickAddEntryMode,
} from './ManualLeadFields';
import {
  ExternalLinkFields,
  QUICK_ADD_STAGES,
  ResumePicker,
  StagePicker,
  type QuickAddMode,
} from './QuickAddPickers';
import type { AddJobOptions, PipelineMutationResult } from './usePipelineApplications';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { recommendResumes } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { dispatchAIApply, formatDispatchToast } from '@jobs/shell/apply/ai-apply/aiApplyActions';
import { queueSkipReason } from '@jobs/shell/apply/ai-apply/aiApplyReasonCopy';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { useDailyJobsLeft } from '@jobs/hooks/useDailyJobsLeft';
import { useUnlimitedJobsUpgrade } from '@jobs/hooks/useUpgradeCheckout';
import { PanelContext } from '@jobs/hooks/panelContext';

/** Inside the dialog, so leaving for the upgrade asks about what was typed. */
function GoUnlimited({ onOpen }: { onOpen: () => void }) {
  const panel = useContext(PanelContext);
  return (
    <button
      tabIndex={0}
      type="button"
      onClick={() => void panel?.close(onOpen)}
      className="font-medium text-accent hover:underline"
    >
      Go unlimited with Pro
    </button>
  );
}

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
  const runtime = useAppRuntime();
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
  /** Added, though the AI Apply step after it failed. */
  const [added, setAdded] = useState(false);
  const guessRef = useRef('');

  useEffect(() => linkRef.current?.focus(), []);

  const jobId = linearBitsJobId(link);
  const external = jobId && entryMode === 'link' ? null : parseHttpUrl(link);
  const loadResumes =
    signedIn && entryMode === 'link' && Boolean(jobId || external) && !resumes.length;
  const resumesQuery = useQuery(
    {
      queryKey: ['jobs', 'quick-add-resumes'],
      queryFn: async () => {
        const result = await listResumesResult();
        if (!result.ok) throw new Error('resumes-load-failed');
        return result.data;
      },
      enabled: loadResumes,
      ...LIVE_READ,
    },
    runtime.queryClient,
  );
  const availableResumes = useMemo(() => {
    const fetched = resumesQuery.data ?? [];
    if (!fetched.length) return resumes;
    const seen = new Set(resumes.map((r) => r.id));
    return [...resumes, ...fetched.filter((r) => !seen.has(r.id))];
  }, [resumes, resumesQuery.data]);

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
  const visibleStages =
    canAIApply && entryMode === 'link' ? QUICK_ADD_STAGES : QUICK_ADD_STAGES.slice(0, 2);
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
        setAdded(true);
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

  const stagePicker = <StagePicker id={id} stages={visibleStages} mode={mode} onChange={setMode} />;

  const resumePicker =
    signedIn || availableResumes.length > 0 ? (
      <ResumePicker
        id={id}
        resumes={availableResumes}
        resumeId={resumeId}
        recommending={recommending}
        canRecommend={Boolean(title.trim() || description.trim() || jobId)}
        recommendHint={recommendHint}
        onRecommend={() => void loadAndMatchResumes()}
        onSelect={(next) => {
          cancelMatch();
          setResumeId(next);
        }}
      />
    ) : null;

  const typed =
    [link, title, company, location, description].some((text) => text.trim()) ||
    lead !== EMPTY_MANUAL_LEAD;

  return (
    <PipelineDialog
      title="Add application"
      description={
        entryMode === 'manual'
          ? 'Enter the role and company to start tracking this lead.'
          : 'Paste a job link from any careers site.'
      }
      icon={PlusIcon}
      hue="amber"
      loading={busy || recommending}
      onClose={onClose}
      onSubmitShortcut={ready && !busy && !recommending ? () => save() : undefined}
      dirty={typed && !tracked && !added}
      discardBody="This application has not been added."
      busy={busy}
    >
      <form
        onChange={() => {
          setTracked(null);
          setAdded(false);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
        aria-label={
          entryMode === 'manual' ? 'Add a manual application' : 'Add an application from a link'
        }
      >
        <div className="jobs-dialog__body grid gap-3">
          {signedIn ? (
            <JobsSegmented
              label="How to add application"
              fill
              value={entryMode}
              options={[
                { id: 'link', label: 'From job link' },
                { id: 'manual', label: 'Manual / recruiter lead' },
              ]}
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
                  <Link2Icon
                    className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink3"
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
                    className={`${FIELD} ps-8`}
                  />
                </div>
                {link.trim() && !jobId && !external ? (
                  <p className="text-[length:var(--fs-xs)] text-ink3">
                    Paste a full link, like https://…
                  </p>
                ) : null}
                {jobId ? (
                  <p className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-good">
                    <BadgeCheckIcon className="h-3.5 w-3.5" aria-hidden />A LinearBits posting — it
                    is added with its full details.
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
                <ExternalLinkFields
                  id={id}
                  title={title}
                  company={company}
                  location={location}
                  description={description}
                  onTitle={(value) => {
                    cancelMatch();
                    setTitle(value);
                  }}
                  onCompany={(value) => {
                    cancelMatch();
                    setCompany(value);
                  }}
                  onLocation={setLocation}
                  onDescription={(value) => {
                    cancelMatch();
                    setDescription(value);
                  }}
                  resumePicker={resumePicker}
                  stagePicker={stagePicker}
                />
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
          <p className="px-4 pb-2 text-end text-[length:var(--fs-xs)] text-ink3">
            {jobsLeft.left} of {jobsLeft.limit} jobs left today.
            {upgrade ? (
              <>
                {' '}
                <GoUnlimited
                  onOpen={() => {
                    onClose();
                    upgrade();
                  }}
                />
              </>
            ) : null}
          </p>
        ) : null}
        {missing.length > 0 ? (
          <p
            id={`${id}-missing`}
            className="px-4 pb-2 text-end text-[length:var(--fs-xs)] text-ink3"
          >
            Add {missing.join(' and ')} to continue.
          </p>
        ) : null}
        <div className="jobs-dialog__foot">
          <DialogShortcutHint label="to add" className="me-auto hidden sm:inline-flex" />
          <PipelineDialogCancel />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!ready || recommending}
            loading={busy}
            aria-describedby={missing.length > 0 ? `${id}-missing` : undefined}
          >
            {aiApply ? (
              <SparklesIcon className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <PlusIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            {aiApply ? 'Import & AI Apply' : 'Add application'}
          </Button>
        </div>
      </form>
    </PipelineDialog>
  );
}
