import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight, ExternalLink, FileText, Loader2, ScanSearch, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { resolveSalary, salaryLabel } from '@jobs/lib/format';
import { Notice } from '@linearbits/design/components';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { departmentLabel } from '@jobs/shell/jobs/data/jobLabels';
import {
  formatJobLocation,
  primaryCountry,
  jobWorkMode,
  WORK_MODE_LABELS,
} from '@jobs/shell/jobs/data/jobLocation';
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
  isPlainPrimaryClick,
  jobCompanionHandoff,
  openJobWithCompanion,
} from '@jobs/shell/hub/shared/companionCapabilities';
import { RoleFastTrackPlaybookPanel } from '@jobs/shell/hub/shared/RoleFastTrackPlaybookPanel';
import { detectAts } from './atsTargeting';
import { JobIntelligenceSections } from './JobIntelligenceSections';
import { sourceLabel } from '../shared/hubUi';
import { displayMatchScore } from './matchExplain';
import {
  JobFactsRail,
  JobLifeTimeline,
  JobSectionList,
  JobSignalsCard,
  RequirementChecklist,
  hasStructuredContent,
  resolveJobIntel,
  SkillHoverProvider,
  SkillHoverZone,
} from '@jobs/shell/jobs/detail';
import { useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
import { useJobDetailLoader } from './useJobDetailLoader';
import { useJobIntelligence } from './useJobIntelligence';
import { listFocusables } from '@linearbits/shared/ui/focusable';
import '../shared/jobSearch.css';
import './jobSearchBoard.css';
import { jobAccent } from './JobRoleArt';
import { JobApplicationKitPanel } from './detail/JobApplicationKitPanel';
import { JobDetailHeader } from './detail/JobDetailHeader';
import { JobDetailNotice } from './detail/JobDetailNotice';
import { LinkOutNotice } from './detail/LinkOutNotice';
import { JobMatchBreakdownPanel } from './detail/JobMatchBreakdownPanel';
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
  onSelectJob,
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
  onSelectJob?: (id: string) => void;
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
    onOpenResumes,
    onApplicationUpdated,
  });

  // Evidence the rail (signals, pay, boards, visa) and the posting column
  // (similar roles) share, loaded once per role.
  const evidence = useJobIntelligence(loading ? null : job);

  const recentId = job?.id ?? null;
  const recentTitle = job?.title ?? '';
  const recentCompany = job?.companyName ?? '';
  const location = useMemo(() => formatJobLocation(job?.location), [job?.location]);
  useEffect(() => {
    if (!loading && recentId && recentTitle) {
      recordViewedJob(recentId);
      recordRecentJob({
        id: recentId,
        title: recentTitle,
        company: recentCompany,
        location: location.label,
      });
    }
  }, [loading, location.label, recentCompany, recentId, recentTitle]);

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
        fallbackResumeId: activeResumeId,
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
    const lines = [
      `${job.title} at ${job.companyName}`,
      [
        job.department ? departmentLabel(job.department) : '',
        location.places.join('; ') || job.location,
        workMode ? WORK_MODE_LABELS[workMode] : '',
      ]
        .filter(Boolean)
        .join(' · '),
      match
        ? `${match.score}% resume match · ${match.matchedSkills.length} strengths · ${match.missingSkills.length} gaps`
        : '',
      job.applyUrl,
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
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
  const onCloseRef = useRef(onClose);
  const keysRef = useRef<Partial<Record<DialogKeyAction | 'closeShortcuts', () => void>>>({});
  useEffect(() => {
    onCloseRef.current = onClose;
    jobIdRef.current = jobId;
    keysRef.current = {
      ...(canStepPrev && onStep ? { prev: () => onStep(-1) } : {}),
      ...(canStepNext && onStep ? { next: () => onStep(1) } : {}),
      ...(job && onNotInterested ? { hide: () => onNotInterested(job) } : {}),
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
    <div className="fixed inset-0 z-50 flex items-stretch justify-center sm:items-center sm:p-4 lg:p-8">
      <button
        type="button"
        aria-label="Close details"
        onClick={onClose}
        className="mobile-drawer-fade jobs-dialog-backdrop absolute inset-0"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={job ? undefined : 'Job details'}
        aria-labelledby={job ? headingId : undefined}
        tabIndex={-1}
        className="jobs-dialog jobs-job-dialog relative flex h-[100dvh] w-full max-w-[72rem] flex-col overflow-hidden outline-none max-sm:rounded-none max-sm:border-0 sm:h-auto sm:max-h-[min(92dvh,60rem)] sm:min-h-[24rem]"
      >
        {loading && !job ? (
          <div role="status" className="flex flex-1 items-center justify-center">
            <Loader2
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
                  <button type="button" onClick={() => void loadJob()} className={PRIMARY_BTN}>
                    Try again
                  </button>
                  <button type="button" onClick={onClose} className={OUTLINE_BTN}>
                    Close
                  </button>
                  {canStepNext && onStep && (
                    <button type="button" onClick={() => onStep(1)} className={OUTLINE_BTN}>
                      Next role
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden />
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
              onStep={onStep}
              linkCopied={linkCopied}
              onCopyJobLink={() => void handleCopyJobLink()}
              onClose={onClose}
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
              onPrepareInterview={onPrepareInterview}
              onScheduleMeeting={onScheduleMeeting}
              canOpenWithCompanion={canOpenWithCompanion}
              onOpenWithCompanion={() => openPostingWithCompanion('apply')}
              onNotInterested={onNotInterested}
              shortcutsOpen={shortcutsOpen}
              shortcutsId={shortcutsId}
              dialogShortcuts={dialogShortcuts}
              onToggleShortcuts={() => setShortcutsOpen((open) => !open)}
              canOpenPosting={actions.canOpenPosting}
            />

            <div
              ref={bodyRef}
              aria-busy={loading || undefined}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6 sm:py-4"
            >
              {loading ? (
                <div role="status" className="flex min-h-[12rem] items-center justify-center">
                  <Loader2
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
                      media={<XCircle className="h-4 w-4 text-bad" aria-hidden />}
                      actions={
                        <button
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

                  {/* Two columns from lg up: the posting reads on the left while the
                  facts rail stays pinned on the right. Below lg the posting comes first and the facts follow. SkillHoverProvider owns one encyclopedia popover; zones
                  wrap only stack + description marks. */}
                  <SkillHoverProvider>
                    <div
                      data-hue={jobAccent(job)}
                      className="jobs-detail-content grid gap-3 lg:grid-cols-[minmax(0,1fr)_18.5rem] lg:items-start lg:gap-4"
                    >
                      {/* The rail scrolls with the posting: pinned, its lower
                      cards would sit out of reach on short screens. */}
                      <div className="jobs-detail-rail space-y-3 lg:order-2">
                        {/* Key facts + stack: the at-a-glance shape of the role. */}
                        <SkillHoverZone>
                          <JobFactsRail
                            job={job}
                            skills={intel?.skills ?? []}
                            skillsSource={intel?.skillsSource ?? 'client'}
                          />
                        </SkillHoverZone>

                        {/* One evidence card: is it live, how it pays, where it is
                        posted, visa. Details sit in popovers. */}
                        <JobSignalsCard
                          job={job}
                          signals={evidence.signals}
                          sponsorship={evidence.sponsorship}
                          sightings={evidence.sightings}
                          compBenchmark={evidence.compBenchmark}
                        />

                        {/* Flags the posting raises + a private role note */}
                        <section
                          className="jobs-card space-y-3 p-4"
                          data-testid="job-friction-and-notes-card"
                        >
                          {frictionSignals.length > 0 ? (
                            <div>
                              <h3 className="text-xs font-semibold tracking-[-0.01em] text-ink">
                                Flags in the posting
                              </h3>
                              <ul className="mt-2 flex flex-wrap gap-1.5">
                                {frictionSignals.map((sig) => (
                                  <li
                                    key={sig.id}
                                    title={sig.detail}
                                    className={cn(
                                      'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[length:var(--fs-2xs)] font-medium',
                                      sig.tone === 'warn'
                                        ? 'border-warn/30 bg-warn/10 text-warn'
                                        : sig.tone === 'good'
                                          ? 'border-good/30 bg-good/10 text-good'
                                          : 'border-edge bg-panel2 text-ink2',
                                    )}
                                  >
                                    <span>{sig.label}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}

                          <div
                            className={cn(
                              frictionSignals.length > 0 &&
                                'border-t border-[var(--jobs-hairline)] pt-2.5',
                            )}
                          >
                            <label className="block text-xs font-semibold tracking-[-0.01em] text-ink">
                              Private role note
                              <textarea
                                rows={2}
                                value={roleNote}
                                maxLength={4000}
                                onChange={(e) => setRoleNote(e.target.value)}
                                placeholder="Referral contact, comp target, or questions to ask…"
                                className="mt-1.5 w-full rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] font-normal text-ink placeholder:text-ink3 focus:border-[var(--jh-line)] focus:outline-none"
                              />
                            </label>
                            {roleNoteProblem ? (
                              <p role="alert" className="mt-1 text-[length:var(--fs-2xs)] text-bad">
                                This note is kept on this device only, not in your account:{' '}
                                {roleNoteProblem}
                              </p>
                            ) : null}
                          </div>
                        </section>
                      </div>

                      <SkillHoverZone className="min-w-0 lg:order-1">
                        {application && canWrite && !guestSave && job.status === 'active' && (
                          <JobApplicationKitPanel
                            job={job}
                            application={application}
                            applicantProfile={applicantProfile}
                            firstPartyJob={actions.firstPartyJob}
                            kitReadiness={actions.kitReadiness}
                            coverLetters={actions.coverLetters}
                            answers={actions.answers}
                            selectedCoverLetterId={actions.selectedCoverLetterId}
                            onSelectCoverLetterId={actions.setSelectedCoverLetterId}
                            selectedAnswerIds={actions.selectedAnswerIds}
                            onToggleAnswerSelection={actions.toggleAnswerSelection}
                            screeningAnswers={actions.screeningAnswers}
                            onChangeScreeningAnswers={actions.setScreeningAnswers}
                            firstPartyConsent={actions.firstPartyConsent}
                            onChangeFirstPartyConsent={actions.setFirstPartyConsent}
                            kitBuilding={actions.kitBuilding}
                            applying={actions.applying}
                            canApply={actions.canApply}
                            canOpenPosting={actions.canOpenPosting}
                            canSubmitKit={actions.canSubmitKit}
                            hasFirstPartyResume={actions.hasFirstPartyResume}
                            requiredScreeningComplete={actions.requiredScreeningComplete}
                            hasAutoApply={actions.hasAutoApply}
                            credits={actions.credits}
                            outOfCredits={actions.outOfCredits}
                            creditsHeldByRuns={actions.creditsHeldByRuns}
                            creditsUnavailableTitle={actions.creditsUnavailableTitle}
                            matchingResumes={actions.matchingResumes}
                            onSetMatchingResumes={actions.setMatchingResumes}
                            resumeRecs={actions.resumeRecs}
                            onSetResumeRecs={actions.setResumeRecs}
                            chosenResumeId={actions.chosenResumeId}
                            onSetChosenResumeId={actions.setChosenResumeId}
                            manualApplyOpen={actions.manualApplyOpen}
                            onSetManualApplyOpen={actions.setManualApplyOpen}
                            detectedAts={detectedAts}
                            onBuildKit={() => void actions.handleBuildKit()}
                            onFirstPartyApply={() => void actions.handleFirstPartyApply()}
                            onAIApply={actions.handleAIApply}
                            onAssistedApply={() => void actions.handleAssistedApply()}
                            onEmailApply={actions.emailApply.request}
                            emailConfirmOpen={actions.emailApply.confirming}
                            onConfirmEmailApply={actions.emailApply.confirm}
                            onCancelEmailApply={actions.emailApply.cancel}
                            onMove={(status) => void actions.handleMove(status)}
                            onNotice={actions.setNotice}
                          />
                        )}

                        {match && !evaluationIsEmpty(match) && (
                          <JobMatchBreakdownPanel
                            match={match}
                            fitScore={fitScore}
                            hasSkillBreakdown={hasSkillBreakdown}
                            onOpenResumeStudio={() => {
                              actions.seedTargetJobInStudio();
                              onOpenResumes();
                            }}
                          />
                        )}

                        {/* Per-requirement breakdown. Server-computed against the résumé;
                  absent when the posting stated nothing parseable. */}
                        {match?.requirements && match.requirements.length > 0 && (
                          <RequirementChecklist className="mb-4" verdicts={match.requirements} />
                        )}

                        {/* Parsed posting body. Falls back to the raw text when the
                  posting is sparse or the parser found no structure. */}
                        {job.description && intel && (
                          <JobSectionList
                            className="mb-4"
                            summary={hasStructuredContent(intel) ? intel.summary : undefined}
                            responsibilities={
                              hasStructuredContent(intel) ? intel.responsibilities : []
                            }
                            requirements={hasStructuredContent(intel) ? intel.requirements : []}
                            niceToHave={hasStructuredContent(intel) ? intel.niceToHave : []}
                            rawFallback={job.description}
                            highlightSkills
                          />
                        )}
                        {job.linkOut && job.linkOutUrl ? (
                          <LinkOutNotice url={job.linkOutUrl} />
                        ) : null}

                        {!loadError && !job.description?.trim() && (
                          <div className="jobs-card mb-4 flex items-start gap-2.5 p-4">
                            <FileText className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold tracking-[-0.01em] text-ink">
                                Full description is on the employer’s site
                              </p>
                              <p className="mt-0.5 text-[length:var(--fs-xs)] text-ink3">
                                {job.source
                                  ? `${sourceLabel(job.source)} shared`
                                  : 'The source shared'}{' '}
                                the title, location, and apply link only.
                              </p>
                              {actions.canOpenPosting && (
                                <a
                                  href={job.applyUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="jobs-card__link mt-2"
                                  onClick={(event) => {
                                    if (canOpenWithCompanion && isPlainPrimaryClick(event)) {
                                      event.preventDefault();
                                      openPostingWithCompanion('job');
                                    }
                                  }}
                                >
                                  Read the posting
                                  <ExternalLink className="h-3 w-3" aria-hidden />
                                </a>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Land this fast — outreach & people playbook */}
                        {canWrite && (
                          <RoleFastTrackPlaybookPanel
                            jobId={job.id}
                            applicationId={application?.id}
                            title={job.title}
                            company={job.companyName}
                            location={job.location}
                            employmentType={job.employmentType}
                            contractType={job.contractType}
                            workMode={job.workMode}
                            description={job.description}
                            skills={job.skills}
                            status={application?.status}
                            postedAt={job.postedAt}
                            signedIn={canWrite}
                            className="mb-4"
                          />
                        )}

                        {/* ATS optimization tips */}
                        {detectedAts && (
                          <details className="jobs-card group mb-4 p-4">
                            <summary className="flex cursor-pointer list-none items-center gap-2.5 text-sm font-semibold tracking-[-0.01em] text-ink [&::-webkit-details-marker]:hidden">
                              <ScanSearch className="size-3.5 shrink-0 text-ink3" aria-hidden />
                              Optimize for {detectedAts.name}
                              <span className="ml-auto text-[length:var(--fs-xs)] font-normal text-ink3 group-open:hidden">
                                Show tips
                              </span>
                            </summary>
                            <ul className="mt-2 list-disc space-y-1 pl-5 text-[length:var(--fs-xs)] text-ink2">
                              {detectedAts.tips.map((tip, i) => (
                                <li key={i}>{tip}</li>
                              ))}
                            </ul>
                          </details>
                        )}

                        <JobIntelligenceSections
                          job={job}
                          activeResumeId={activeResumeId}
                          signedIn={!guestSave && canWrite}
                          intel={evidence}
                          {...(onSelectJob ? { onSelectJob } : {})}
                        />
                        {/* life timeline */}
                        <JobLifeTimeline className="mt-3" events={job.events} />
                      </SkillHoverZone>
                    </div>
                  </SkillHoverProvider>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {composing && job && (
        <Suspense fallback={null}>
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
