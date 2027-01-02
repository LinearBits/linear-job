import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRightIcon, Loader2Icon, XCircleIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { resolveSalary, salaryLabel } from '@jobs/lib/format';
import { Notice } from '@linearbits/design/components';
import { LoadingLine } from '@linearbits/sdk/ui';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { formatJobLocation, primaryCountry, jobWorkMode } from '@jobs/shell/jobs/data/jobLocation';
import {
  type Application,
  type ApplicationStatus,
  type JobMatch,
  type JobSummary,
} from '@jobs/shell/jobs/data/jobsApi';
import { jobsHref, searchJobPath } from '@jobs/jobsPaths';
import { recordRecentJob, recordViewedJob } from '@jobs/hooks/useJobsUiPrefs';
import {
  companionCanOpenJob,
  jobCompanionHandoff,
  openJobWithCompanion,
} from '@jobs/shell/hub/shared/companionCapabilities';
import { detectAts } from './atsTargeting';
import { displayMatchScore } from './matchExplain';
import { resolveJobIntel } from '@jobs/shell/jobs/detail';
import { useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
import { useJobDetailLoader } from './useJobDetailLoader';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useJobsOverlayTheme } from '@jobs/design/components/JobsOverlayContext';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import '../shared/jobSearch.css';
import './jobSearchBoard.css';
import { jobBriefText } from './detail/jobBrief';
import { JobDetailHeader } from './detail/JobDetailHeader';
import { JobDetailNotice } from './detail/JobDetailNotice';
import { JobDetailPostingContent } from './detail/JobDetailPostingContent';
import { useJobApplicationActions } from './detail/useJobApplicationActions';
import {
  ARROW_OWNERS,
  DIALOG_KEYS,
  type DialogKeyAction,
  OUTLINE_BTN,
  PRIMARY_BTN,
  evaluationIsEmpty,
  isTopModal,
  loadErrorMessage,
  scanPostingFriction,
  type PostingFrictionSignal,
} from './detail/jobDetailHelpers';
import { useSyncedRoleNote } from '@jobs/shell/deviceNotes/useSyncedNotes';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';

export { scanPostingFriction, type PostingFrictionSignal };

const TemplateComposerDialog = lazy(() =>
  import('@jobs/shell/apply/templates/TemplateComposerDialog').then((m) => ({
    default: m.TemplateComposerDialog,
  })),
);

/**
 * The role dialog: a centered modal (full-screen sheet on phones) opened from
 * a result's Apply or title. Header names the role, the body reads the posting
 * beside a facts rail, and the footer carries every action ending in Apply.
 */
export function JobDetailDrawer({
  jobId,
  summary,
  match,
  application,
  activeResumeId,
  canWrite,
  guestSave = false,
  onClose,
  onSave,
  onMove,
  onLinkVariant,
  onPrepareInterview,
  onScheduleMeeting,
  onOpenResumes,
  onApplicationUpdated,
  position = null,
  onStep,
  onNotInterested,
}: {
  jobId: string;
  summary?: JobSummary | null;
  match: JobMatch | null;
  application: Application | null;
  activeResumeId: string | null;
  canWrite: boolean;
  guestSave?: boolean;
  onClose: () => void;
  onSave: (jobId: string) => Promise<string | null>;
  onMove: (id: string, status: ApplicationStatus) => Promise<string | null>;
  onLinkVariant: (id: string, resumeVariantId: string) => Promise<string | null>;
  onPrepareInterview: (job: JobSummary) => void;
  onScheduleMeeting?: (job: JobSummary) => void;
  onOpenResumes: () => void;
  onApplicationUpdated?: (app: Application) => void;
  /** Where this role sits in the visible results, for "3 of 30" and prev/next. */
  position?: { index: number; total: number } | null;
  onStep?: (direction: 1 | -1) => void;
  /** Hides the role from results; the page moves on to the next one. */
  onNotInterested?: (job: JobSummary) => void;
}) {
  const runtime = useAppRuntime();
  const overlayTheme = useJobsOverlayTheme();
  useBodyScrollLock(true);
  const [copyFlash, setCopyFlash] = useState<'ok' | 'err' | null>(null);
  const copyFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const linkCopiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const headingId = useId();
  const jobIdRef = useRef(jobId);
  const openedJobIdRef = useRef(jobId);

  const {
    applicantProfile,
    job,
    loadError,
    loading,
    reload: reloadJob,
  } = useJobDetailLoader({ jobId, summary, canWrite, guestSave });

  const actions = useJobApplicationActions({
    jobId,
    jobIdRef,
    job,
    application,
    activeResumeId,
    canWrite,
    guestSave,
    onSave,
    onMove,
    onLinkVariant,
    onClose,
    onOpenResumes,
    onApplicationUpdated,
  });
  // Every way to another role or page asks first while the employer's questions hold answers.
  const closeRole = () => void actions.close();
  const stepRole = onStep && ((direction: 1 | -1) => void actions.close(() => onStep(direction)));
  const hideRole =
    onNotInterested && ((role: JobSummary) => void actions.close(() => onNotInterested(role)));

  const recentId = job?.id ?? null;
  const recentTitle = job?.title ?? '';
  const recentCompany = job?.companyName ?? '';
  const location = useMemo(() => formatJobLocation(job?.location), [job?.location]);
  useEffect(() => {
    if (!loading && recentId && recentTitle) {
      recordViewedJob(recentId, runtime);
      recordRecentJob(
        {
          id: recentId,
          title: recentTitle,
          company: recentCompany,
          location: location.label,
        },
        runtime,
      );
    }
  }, [loading, location.label, recentCompany, recentId, recentTitle, runtime]);

  // The skill vocabulary grows when the Tech Encyclopedia lands; re-resolve then.
  const skillVocabulary = useSkillVocabulary();
  // Structured posting content. Server-stored intelligence is preferred; this
  // resolves the fallback chain so the body never renders as a raw text dump.
  const intel = useMemo(
    () => resolveJobIntel(job),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the vocabulary version gates enrichment
    [job, skillVocabulary.version],
  );
  const workMode = job ? jobWorkMode(job) : null;
  // The first place's own country, shown once.
  const country = job ? primaryCountry(job.location) : '';
  const canOpenWithCompanion =
    actions.canOpenPosting && companionCanOpenJob(actions.companion.state, job?.applyUrl);
  const openPostingWithCompanion = (tab: 'apply' | 'job' = 'apply') => {
    if (!job) return;
    void openJobWithCompanion(
      actions.companion.openJob,
      job.applyUrl,
      jobCompanionHandoff(job, application, {
        tab,
        resumeId: actions.chosenResumeId,
      }),
    );
  };

  const loadJob = async () => {
    actions.setNotice(null);
    await reloadJob();
  };

  // Copy confirmations belong to one role: stepping to the next clears them.
  useEffect(() => {
    setCopyFlash(null);
    setLinkCopied(false);
    return () => {
      if (copyFlashTimer.current) clearTimeout(copyFlashTimer.current);
      if (linkCopiedTimer.current) clearTimeout(linkCopiedTimer.current);
    };
  }, [jobId]);

  const flashCopyBrief = (kind: 'ok' | 'err') => {
    if (copyFlashTimer.current) clearTimeout(copyFlashTimer.current);
    setCopyFlash(kind);
    copyFlashTimer.current = setTimeout(() => setCopyFlash(null), 1600);
  };

  const handleCopyBrief = async () => {
    if (!job) return;
    try {
      await navigator.clipboard.writeText(jobBriefText(job, match));
      flashCopyBrief('ok');
    } catch {
      flashCopyBrief('err');
    }
  };

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const canStepPrev = Boolean(onStep && position && position.index > 0);
  const canStepNext = Boolean(onStep && position && position.index < position.total - 1);

  // The trap effect's cleanup restores focus to the pre-open element, so it may
  // only run on true unmount. Handlers live in refs so a parent passing a new
  // identity each render can't tear the trap down mid-interaction.
  const onCloseRef = useRef(closeRole);
  const keysRef = useRef<Partial<Record<DialogKeyAction | 'closeShortcuts', () => void>>>({});
  useEffect(() => {
    onCloseRef.current = closeRole;
    jobIdRef.current = jobId;
    keysRef.current = {
      ...(canStepPrev && stepRole ? { prev: () => stepRole(-1) } : {}),
      ...(canStepNext && stepRole ? { next: () => stepRole(1) } : {}),
      ...(job && hideRole ? { hide: () => hideRole(job) } : {}),
      ...(job && !application && canWrite && !actions.saving
        ? { save: () => void actions.handleSave() }
        : {}),
      ...(job ? { shortcuts: () => setShortcutsOpen((open) => !open) } : {}),
      ...(shortcutsOpen ? { closeShortcuts: () => setShortcutsOpen(false) } : {}),
    };
  });

  const [composing, setComposing] = useState(false);
  const [roleNote, setRoleNote, roleNoteProblem] = useSyncedRoleNote(jobId);
  const frictionSignals = useMemo(
    () => scanPostingFriction(job?.description, job?.title),
    [job?.description, job?.title],
  );

  const handleCopyJobLink = async () => {
    if (!job) return;
    const url = `${window.location.origin}${jobsHref(searchJobPath(job.id))}`;
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      if (linkCopiedTimer.current) clearTimeout(linkCopiedTimer.current);
      linkCopiedTimer.current = setTimeout(() => setLinkCopied(false), 1500);
    } catch {
      /* ignore clipboard refusal */
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (!dialog || !isTopModal(dialog)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        const closeShortcuts = keysRef.current.closeShortcuts;
        if (closeShortcuts) closeShortcuts();
        else onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') {
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
        if (isTypingTarget(e.target)) return;
        const action = DIALOG_KEYS[e.key];
        if (!action) return;
        if (
          e.key.startsWith('Arrow') &&
          (e.shiftKey || (e.target instanceof Element && e.target.closest(ARROW_OWNERS)))
        ) {
          return;
        }
        const run = keysRef.current[action];
        if (!run) return;
        e.preventDefault();
        run();
        return;
      }
      const focusable = listFocusables(dialog);
      if (focusable.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const openedJobId = openedJobIdRef.current;
    const openedIndex = Array.from(
      document.querySelectorAll<HTMLElement>('[data-job-open]'),
    ).findIndex((el) => el.dataset.jobOpen === openedJobId);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      // After stepping through results, return to the card of the role last shown.
      const current = jobIdRef.current;
      const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-job-open]'));
      const card =
        current === openedJobId ? undefined : cards.find((el) => el.dataset.jobOpen === current);
      const target = card ?? previousFocusRef.current;
      if (target?.isConnected) {
        target.focus();
        return;
      }
      // The role was hidden, so its card is gone: land on the card now in its place.
      (cards[Math.min(Math.max(openedIndex, 0), cards.length - 1)] ?? null)?.focus();
    };
  }, []);

  // A new role starts at the top. Focus stays on a control that survived the
  // swap (prev/next) and otherwise returns to the dialog.
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    const frame = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (dialog && !dialog.contains(document.activeElement)) dialog.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [jobId]);

  const detectedAts = job?.status === 'active' ? detectAts(job.applyUrl) : null;
  const scoredMatch = match && !evaluationIsEmpty(match) ? match : null;
  // The ring shows only a real comparison: never "0%" or a "Needs review" number.
  const fitScore = displayMatchScore(scoredMatch);
  const hasSkillBreakdown =
    match != null &&
    (match.requirementCount !== undefined ||
      match.matchedSkills.length + match.missingSkills.length > 0);
  const salary = job ? resolveSalary(job) : null;
  const pay = job && salary ? { label: salaryLabel(job), title: salary.ariaLabel } : null;
  const dialogShortcuts = [
    ...(position && onStep ? [{ keys: ['←', '→'], label: 'Previous / next role (or k / j)' }] : []),
    ...(canWrite && !application ? [{ keys: ['s'], label: 'Save to tracker' }] : []),
    ...(onNotInterested ? [{ keys: ['h'], label: 'Not interested' }] : []),
    { keys: ['Esc'], label: 'Close' },
    { keys: ['?'], label: 'Show or hide shortcuts' },
  ];

  const notice = actions.notice;

  return (
    <div
      data-hue={overlayTheme.hue}
      data-density={overlayTheme.density}
      data-jobs-ui-density={overlayTheme.uiDensity}
      className="jobs-overlay fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4 lg:p-8"
    >
      <button
        tabIndex={0}
        type="button"
        aria-label="Close details"
        onClick={closeRole}
        className="mobile-drawer-fade jobs-dialog-backdrop absolute inset-0"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={job ? undefined : 'Job details'}
        aria-labelledby={job ? headingId : undefined}
        data-hue="sky"
        data-density={overlayTheme.density}
        data-jobs-ui-density={overlayTheme.uiDensity}
        tabIndex={-1}
        className="jobs-app jobs-dialog jobs-job-dialog relative flex w-full max-w-[72rem] flex-col overflow-hidden overscroll-contain border-t-2 border-t-[var(--jh)] outline-none max-sm:mt-auto max-sm:h-[94dvh] max-sm:max-h-[94dvh] max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:border-x-0 max-sm:border-b-0 sm:h-auto sm:max-h-[min(92dvh,60rem)] sm:min-h-[24rem]"
      >
        <LoadingLine loading={loading} label="Loading posting" />
        {loading && !job ? (
          <div role="status" className="flex flex-1 items-center justify-center">
            <Loader2Icon
              className="h-5 w-5 animate-spin text-ink3 motion-reduce:animate-none"
              aria-hidden
            />
            <span className="sr-only">Loading the role…</span>
          </div>
        ) : !job ? (
          <div className="flex flex-1 items-center justify-center px-6">
            <JobsEmptyState
              art="search"
              title="Posting unavailable"
              hint={loadErrorMessage(loadError ?? 'server')}
              actions={
                <>
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => void loadJob()}
                    className={PRIMARY_BTN}
                  >
                    Try again
                  </button>
                  <button tabIndex={0} type="button" onClick={closeRole} className={OUTLINE_BTN}>
                    Close
                  </button>
                  {canStepNext && stepRole && (
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => stepRole(1)}
                      className={OUTLINE_BTN}
                    >
                      Next role
                      <ChevronRightIcon className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  )}
                </>
              }
            />
          </div>
        ) : (
          <>
            <JobDetailHeader
              job={job}
              headingId={headingId}
              scoredMatch={scoredMatch}
              fitScore={fitScore}
              position={position}
              canStepPrev={canStepPrev}
              canStepNext={canStepNext}
              onStep={stepRole}
              linkCopied={linkCopied}
              onCopyJobLink={() => void handleCopyJobLink()}
              onClose={closeRole}
              eligibility={actions.eligibility}
              pay={pay}
              workMode={workMode}
              location={location}
              country={country}
              detectedAts={detectedAts}
              application={application}
              pendingStatus={actions.pendingStatus}
              onMove={(status) => void actions.handleMove(status)}
              canWrite={canWrite}
              guestSave={guestSave}
              saving={actions.saving}
              onSave={() => void actions.handleSave()}
              tailoring={actions.tailoring}
              activeResumeId={activeResumeId}
              onTailor={() => void actions.handleTailor()}
              copyFlash={copyFlash}
              onCopyBrief={() => void handleCopyBrief()}
              onOpenCompose={() => setComposing(true)}
              onPrepareInterview={(role) => void actions.close(() => onPrepareInterview(role))}
              onScheduleMeeting={onScheduleMeeting}
              canOpenWithCompanion={canOpenWithCompanion}
              onOpenWithCompanion={() => openPostingWithCompanion('apply')}
              onNotInterested={hideRole}
              shortcutsOpen={shortcutsOpen}
              shortcutsId={shortcutsId}
              dialogShortcuts={dialogShortcuts}
              onToggleShortcuts={() => setShortcutsOpen((open) => !open)}
              canOpenPosting={actions.canOpenPosting}
            />

            <div
              ref={bodyRef}
              aria-busy={loading || undefined}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4"
            >
              {loading ? (
                <div role="status" className="flex min-h-[12rem] items-center justify-center">
                  <Loader2Icon
                    className="h-5 w-5 animate-spin text-ink3 motion-reduce:animate-none"
                    aria-hidden
                  />
                  <span className="sr-only">Loading the full posting…</span>
                </div>
              ) : (
                <>
                  {loadError && (
                    <Notice
                      badge="Partial"
                      badgeTone="warning"
                      title="Full details unavailable"
                      description={loadErrorMessage(loadError)}
                      className="mb-4"
                      media={<XCircleIcon className="h-4 w-4 text-bad" aria-hidden />}
                      actions={
                        <button
                          tabIndex={0}
                          type="button"
                          onClick={() => void loadJob()}
                          className="text-[length:var(--fs-xs)] font-semibold text-[var(--jh-ink)] hover:underline"
                        >
                          Retry
                        </button>
                      }
                    />
                  )}
                  {notice && (
                    <JobDetailNotice
                      notice={notice}
                      applyUrl={actions.canOpenPosting ? job?.applyUrl : undefined}
                      assistedApplyDisabled={
                        !actions.canOpenPosting ||
                        !actions.canSubmitKit ||
                        actions.applying ||
                        application?.status !== 'saved'
                      }
                      onAssistedApply={() => void actions.handleAssistedApply()}
                    />
                  )}

                  <JobDetailPostingContent
                    job={job}
                    match={match}
                    application={application}
                    applicantProfile={applicantProfile}
                    canWrite={canWrite}
                    guestSave={guestSave}
                    loadError={loadError}
                    intel={intel}
                    actions={actions}
                    detectedAts={detectedAts}
                    fitScore={fitScore}
                    hasSkillBreakdown={hasSkillBreakdown}
                    frictionSignals={frictionSignals}
                    roleNote={roleNote}
                    roleNoteProblem={roleNoteProblem}
                    canOpenWithCompanion={canOpenWithCompanion}
                    onRoleNoteChange={setRoleNote}
                    onOpenPostingWithCompanion={openPostingWithCompanion}
                    onOpenResumes={() => void actions.close(onOpenResumes)}
                  />
                </>
              )}
            </div>
          </>
        )}
      </div>
      {composing && job && (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading composer…
            </div>
          }
        >
          <TemplateComposerDialog
            status={application?.status ?? 'saved'}
            context={{ role: job.title, company: job.companyName }}
            onClose={() => setComposing(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
