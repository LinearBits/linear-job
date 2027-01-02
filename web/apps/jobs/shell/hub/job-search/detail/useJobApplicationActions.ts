import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { track } from '@/lib/analytics/track';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useEntitlements } from '@/shell/jobsHostSeam';
import { useAiApplyPlan } from '@jobs/hooks/useAiApplyPlan';
import { useGuardedClose } from '@jobs/hooks/useGuardedClose';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import { customizeResume } from '@jobs/shell/resumes/data/resumesApi';
import { writeTargetJob } from '@jobs/shell/resumes/studio/targetJob';
import { jobEligibility } from '../../../jobs/data/jobEligibility';
import {
  applyToPlatformJob,
  type Application,
  type ApplicationStatus,
  type JobDetail,
} from '@jobs/shell/jobs/data/jobsApi';
import { buildApplicationKit, submitApplication } from '../../auto-apply/autoApplyApi';
import {
  companionWakeAction,
  dispatchAIApply,
  formatDispatchToast,
  isAIApplyUpgradeError,
} from '@jobs/shell/apply/ai-apply/aiApplyActions';
import type { ResumeRecommendation } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { queueSkipReason } from '@jobs/shell/apply/ai-apply/aiApplyReasonCopy';
import {
  companionCanOpenJob,
  jobCompanionHandoff,
  openJobWithCompanion,
} from '@jobs/shell/hub/shared/companionCapabilities';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import {
  hasScreeningAnswer,
  screeningQuestionKey,
  screeningQuestionText,
  type ScreeningAnswerValue,
} from '../jobApplyScreening';
import { kitBuildNotice, type JobDrawerNotice } from './jobDetailHelpers';
import { useEmailApply } from './useEmailApply';
import { useJobKitResources } from './useJobKitResources';

export interface UseJobApplicationActionsParams {
  jobId: string;
  jobIdRef: MutableRefObject<string>;
  job: JobDetail | null;
  application: Application | null;
  activeResumeId: string | null;
  canWrite: boolean;
  guestSave: boolean;
  onSave: (jobId: string) => Promise<string | null>;
  onMove: (id: string, status: ApplicationStatus) => Promise<string | null>;
  onLinkVariant: (id: string, resumeVariantId: string) => Promise<string | null>;
  onClose: () => void;
  onOpenResumes: () => void;
  onApplicationUpdated: ((app: Application) => void) | undefined;
}

/**
 * Controller hook managing job saving, tracker stage queueing, resume tailoring,
 * kit building, credits, and AI/assisted/email/first-party application submission.
 */
export function useJobApplicationActions({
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
}: UseJobApplicationActionsParams) {
  const [saving, setSaving] = useState(false);
  const [tailoring, setTailoring] = useState(false);
  const [kitBuilding, setKitBuilding] = useState(false);
  const [applying, setApplying] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<ApplicationStatus | null>(null);
  const moveQueueRef = useRef<{ inFlight: boolean; next: ApplicationStatus | null }>({
    inFlight: false,
    next: null,
  });
  const applyInFlight = useRef(false);
  const {
    credits,
    coverLetters,
    answers,
    selectedCoverLetterId,
    setSelectedCoverLetterId,
    selectedAnswerIds,
    toggleAnswerSelection,
    kitReadiness,
    setKitReadiness,
    outOfCredits,
    creditsHeldByRuns,
    creditsUnavailableTitle,
    readinessComplete,
    creditsLeft,
  } = useJobKitResources({
    jobId,
    applicationId: application?.id,
    applicationCoverLetterId: application?.coverLetterId,
    canWrite,
    guestSave,
    hasApplication: application != null,
  });
  const [screeningAnswers, setScreeningAnswers] = useState<Record<string, ScreeningAnswerValue>>(
    {},
  );
  const [firstPartyConsent, setFirstPartyConsent] = useState(false);
  const [notice, setNotice] = useState<JobDrawerNotice | null>(null);
  const [resumeRecs, setResumeRecs] = useState<ResumeRecommendation[] | null>(null);
  const [chosenResumeId, setChosenResumeId] = useState<string>('');
  const [matchingResumes, setMatchingResumes] = useState(false);
  const [manualApplyOpen, setManualApplyOpen] = useState(false);

  const companion = useCompanionBridge();
  const hasAutoApply = useAiApplyPlan(useEntitlements().can) !== 'locked';
  const aiApplyEnabled = useFeatureFlag('jobs_ai_apply');
  const { startUpgrade: startAIApplyUpgrade, available: aiApplyUpgradeAvailable } =
    useUpgradeCheckout('auto_apply', 'job-drawer');

  const eligibility = job ? jobEligibility(job) : null;
  const canApply = eligibility?.canApply === true;
  const canOpenPosting = !!job && canApply && !!job.applyUrl && isSafeHttpUrl(job.applyUrl);
  const canSubmitKit = Boolean(application?.kitReady && readinessComplete);
  const firstPartyJob = job?.applicationChannel === 'internal';
  const { close } = useGuardedClose(onClose, {
    // The answers stay on screen once sent, and are not unsaved any more.
    dirty:
      firstPartyJob &&
      !application?.appliedAt &&
      Object.values(screeningAnswers).some(hasScreeningAnswer),
    discardBody: 'Your answers to the employer have not been sent.',
  });
  const jobScreeningQuestions = firstPartyJob ? (job.screeningQuestions ?? []) : [];
  const firstPartyResumeVariantId = application?.resumeVariantId ?? undefined;
  const firstPartyResumeId = firstPartyResumeVariantId
    ? undefined
    : (application?.resumeId ?? activeResumeId ?? undefined);
  const hasFirstPartyResume = Boolean(firstPartyResumeVariantId || firstPartyResumeId);
  const requiredScreeningComplete = jobScreeningQuestions.every((question, index) => {
    if (!question.required) return true;
    return hasScreeningAnswer(screeningAnswers[screeningQuestionKey(question, index)]);
  });

  useEffect(() => {
    setNotice(null);
    setManualApplyOpen(false);
    setResumeRecs(null);
    setChosenResumeId('');
  }, [jobId]);

  useEffect(() => {
    moveQueueRef.current = { inFlight: false, next: null };
    setPendingStatus(null);
    setScreeningAnswers({});
    setFirstPartyConsent(false);
  }, [jobId]);

  const seedTargetJobInStudio = useCallback(() => {
    if (!job || !activeResumeId) return;
    writeTargetJob(activeResumeId, {
      role: job.title,
      company: job.companyName,
      description: job.description ?? '',
      focus: '',
      jobId: job.id,
      updatedAt: new Date().toISOString(),
    });
  }, [activeResumeId, job]);

  const handleSave = async () => {
    const forJob = jobId;
    setSaving(true);
    try {
      const err = await onSave(forJob);
      if (!leftRole(forJob)) setNotice(err ? { kind: 'err', text: err } : null);
    } finally {
      if (!leftRole(forJob)) setSaving(false);
    }
  };

  const handleMove = async (status: ApplicationStatus) => {
    if (!application || !canWrite) return;
    setPendingStatus(status);
    const queue = moveQueueRef.current;
    if (queue.inFlight) {
      queue.next = status;
      return;
    }
    queue.inFlight = true;
    let target: ApplicationStatus | null = status;
    let err: string | null = null;
    while (target) {
      queue.next = null;
      err = await onMove(application.id, target);
      target = queue.next;
    }
    queue.inFlight = false;
    if (moveQueueRef.current !== queue) return;
    setPendingStatus(null);
    if (err) setNotice({ kind: 'err', text: err });
  };

  const handleTailor = async () => {
    if (!job || !activeResumeId || tailoring) return;
    const forJob = jobId;
    setTailoring(true);
    setNotice(null);
    const focus = [job.title, job.department].filter(Boolean).join(' ').toLowerCase();
    try {
      const res = await customizeResume(activeResumeId, {
        focus: focus || job.title.toLowerCase(),
        targetRole: job.title,
        mode: 'rules',
        save: true,
        label: `${job.companyName} — ${job.title}`,
        jobId: job.id,
        jobTitle: job.title,
        jobCompany: job.companyName,
      });
      const linked =
        res.ok && application && res.result.variant
          ? await onLinkVariant(application.id, res.result.variant.id)
          : null;
      if (leftRole(forJob)) return;
      if (!res.ok) {
        setNotice({ kind: 'err', text: res.error });
        return;
      }
      if (linked) {
        setNotice({ kind: 'err', text: linked });
        return;
      }
      seedTargetJobInStudio();
      setNotice({
        kind: 'ok',
        text:
          application && res.result.variant
            ? `Tailored variant linked to your ${job.companyName} application`
            : `Tailored variant saved for ${job.companyName}`,
        ...(activeResumeId
          ? {
              actionButtonLabel: 'Open in Tailor Studio',
              onAction: () => {
                seedTargetJobInStudio();
                void close(onOpenResumes);
              },
            }
          : {}),
      });
    } finally {
      if (!leftRole(forJob)) setTailoring(false);
    }
  };

  const leftRole = (forJob: string) => jobIdRef.current !== forJob;

  const handleBuildKit = async () => {
    if (!application || guestSave || kitBuilding) return;
    const forJob = jobId;
    setKitBuilding(true);
    setNotice(null);
    try {
      const result = await buildApplicationKit(application.id, {
        ...(application.resumeVariantId ? { resumeVariantId: application.resumeVariantId } : {}),
        ...(selectedCoverLetterId ? { coverLetterId: selectedCoverLetterId } : {}),
        ...(selectedAnswerIds.length ? { answerIds: selectedAnswerIds } : {}),
      });
      onApplicationUpdated?.(result.application);
      if (leftRole(forJob)) return;
      setKitReadiness(result.readiness);
      setNotice(kitBuildNotice(result.readiness));
    } catch (err) {
      if (leftRole(forJob)) return;
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Kit build failed' });
    } finally {
      setKitBuilding(false);
    }
  };

  const handleAssistedApply = async () => {
    if (!job || !jobEligibility(job).canApply || application?.status !== 'saved') return;
    if (
      !canWrite ||
      guestSave ||
      !application ||
      applying ||
      applyInFlight.current ||
      !canOpenPosting
    )
      return;
    const companionReady = companionCanOpenJob(companion.state, job.applyUrl);
    const employerTab = companionReady ? null : window.open('about:blank', '_blank');
    if (!companionReady && (!employerTab || employerTab.closed)) {
      return setNotice({
        kind: 'err',
        text: 'Allow pop-ups for Jobs and try assisted apply again.',
      });
    }
    if (employerTab) employerTab.opener = null;
    const forJob = jobId;
    applyInFlight.current = true;
    setApplying(true);
    setNotice(null);
    try {
      const res = await submitApplication(application.id);
      onApplicationUpdated?.(res.application);
      track('jobs_apply', { signed_in: 'yes' });
      const employerUrl = res.applyUrl && isSafeHttpUrl(res.applyUrl) ? res.applyUrl : job.applyUrl;
      if (companionReady) {
        void openJobWithCompanion(
          companion.openJob,
          employerUrl,
          jobCompanionHandoff(job, res.application, {
            tab: 'apply',
            resumeId: chosenResumeId,
          }),
        );
      } else if (employerTab && !employerTab.closed) employerTab.location.replace(employerUrl);
      if (leftRole(forJob)) return;
      setNotice({
        kind: 'ok',
        text: 'Assisted apply recorded. Finish and submit the form on the employer’s site.',
      });
    } catch (err) {
      employerTab?.close();
      if (leftRole(forJob)) return;
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Apply failed' });
    } finally {
      setApplying(false);
      applyInFlight.current = false;
    }
  };

  const handleAIApply = async () => {
    if (!aiApplyEnabled || firstPartyJob) return;
    if (!job || !jobEligibility(job).canApply || application?.status !== 'saved') return;
    if (!canWrite || guestSave || !application || applying || applyInFlight.current) return;
    if (!hasAutoApply) {
      if (aiApplyUpgradeAvailable) {
        startAIApplyUpgrade();
      } else {
        setNotice({
          kind: 'todo',
          text: 'AI Apply is a Pro feature. Upgrade to LinearBits Pro to automate applications.',
        });
      }
      return;
    }
    const forJob = jobId;
    applyInFlight.current = true;
    setApplying(true);
    setNotice(null);
    try {
      const selectedResume = chosenResumeId || application.resumeId || activeResumeId || undefined;
      const res = await dispatchAIApply({
        applicationIds: [application.id],
        ...(selectedResume ? { resumeId: selectedResume } : {}),
        autoEnableIfPaused: true,
        bridge: companion,
      });
      if (res.canceled) return;
      const run = res.queued[0];
      const skip = res.skipped[0];
      if (!run) {
        if (leftRole(forJob)) return;
        setNotice({
          kind: 'err',
          text: skip
            ? `AI Apply skipped this job: ${queueSkipReason(skip.reason)}.`
            : 'AI Apply could not queue this job.',
        });
        return;
      }
      track('jobs_apply', { signed_in: 'yes' });
      if (run.status === 'submitted') {
        const appliedAt = run.finishedAt ?? new Date().toISOString();
        onApplicationUpdated?.({
          ...application,
          status: 'applied',
          applyMethod: 'ai',
          appliedAt,
          updatedAt: appliedAt,
        });
      }
      notifyCreditsChanged();
      if (leftRole(forJob)) return;
      const toast = formatDispatchToast(res);
      const openAIApply = { actionLabel: 'Open AI Apply', actionTo: JOBS_PATHS.applyAI };
      const wake = companionWakeAction(res.wakeOutcome, companion, (text, ok, again) =>
        setNotice(
          ok
            ? { kind: 'ok', text, ...openAIApply }
            : {
                kind: 'err',
                text,
                ...(again ? { actionButtonLabel: again.label, onAction: again.run } : {}),
              },
        ),
      );
      setNotice({
        kind: 'ok',
        text: toast.text,
        ...openAIApply,
        ...(wake ? { actionButtonLabel: wake.label, onAction: wake.run } : {}),
      });
    } catch (err) {
      if (isAIApplyUpgradeError(err) && aiApplyUpgradeAvailable) {
        startAIApplyUpgrade();
      } else if (!leftRole(forJob)) {
        setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'AI Apply failed' });
      }
    } finally {
      setApplying(false);
      applyInFlight.current = false;
    }
  };

  const emailApply = useEmailApply({
    jobId,
    job,
    application,
    canWrite,
    guestSave,
    applying,
    applyInFlight,
    setApplying,
    setNotice,
    leftRole,
    creditsLeft,
    onApplicationUpdated,
  });

  const handleFirstPartyApply = async () => {
    if (!job || !jobEligibility(job).canApply || application?.status !== 'saved') return;
    if (
      !canWrite ||
      guestSave ||
      !job ||
      !application ||
      !firstPartyJob ||
      !hasFirstPartyResume ||
      !requiredScreeningComplete ||
      !firstPartyConsent ||
      applying ||
      applyInFlight.current
    ) {
      return;
    }
    const forJob = jobId;
    applyInFlight.current = true;
    setApplying(true);
    setNotice(null);
    try {
      const submittedAnswers = Object.fromEntries(
        jobScreeningQuestions
          .map((question, index) => {
            const key = screeningQuestionKey(question, index);
            const value = screeningAnswers[key];
            if (!hasScreeningAnswer(value)) return null;
            return [key, typeof value === 'string' ? value.trim() : value] as const;
          })
          .filter((entry): entry is readonly [string, ScreeningAnswerValue] => entry !== null),
      );
      const selectedCoverLetter = coverLetters.find(
        (letter) => letter.id === selectedCoverLetterId,
      );
      const idempotencyKey = `first-party:${application.id}`;
      const result = await applyToPlatformJob(
        job.id,
        {
          ...(firstPartyResumeVariantId
            ? { resumeVariantId: firstPartyResumeVariantId }
            : { resumeId: firstPartyResumeId! }),
          ...(selectedCoverLetter?.body ? { coverLetter: selectedCoverLetter.body } : {}),
          answers: submittedAnswers,
          consent: true,
          consentVersion: 'first-party-v1',
        },
        idempotencyKey,
      );
      if (!result.ok) {
        if (leftRole(forJob)) return;
        const missingLabels = (result.missingQuestionIds ?? []).map((id) => {
          const index = jobScreeningQuestions.findIndex(
            (question, questionIndex) => screeningQuestionKey(question, questionIndex) === id,
          );
          const question = index >= 0 ? jobScreeningQuestions[index] : undefined;
          return question ? screeningQuestionText(question, index) : id;
        });
        setNotice({
          kind: 'err',
          text:
            missingLabels.length > 0
              ? `Answer the required employer question${missingLabels.length === 1 ? '' : 's'}: ${missingLabels.join('; ')}`
              : result.error,
        });
        return;
      }
      const appliedAt = result.data.submission.submittedAt || new Date().toISOString();
      onApplicationUpdated?.({
        ...application,
        status: 'applied',
        applyMethod: 'internal',
        kitReady: true,
        answersSnapshot: submittedAnswers,
        appliedAt,
        updatedAt: result.data.submission.updatedAt || appliedAt,
      });
      if (leftRole(forJob)) return;
      setNotice({
        kind: 'ok',
        text: result.data.created
          ? `Application submitted directly to ${job.companyName}.`
          : `${job.companyName} already received this application; no duplicate was created.`,
      });
    } catch (error) {
      if (leftRole(forJob)) return;
      setNotice({
        kind: 'err',
        text: error instanceof Error ? error.message : 'Application submission failed',
      });
    } finally {
      setApplying(false);
      applyInFlight.current = false;
    }
  };

  return {
    close,
    saving,
    tailoring,
    kitBuilding,
    applying,
    pendingStatus,
    credits,
    coverLetters,
    answers,
    selectedCoverLetterId,
    setSelectedCoverLetterId,
    selectedAnswerIds,
    toggleAnswerSelection,
    screeningAnswers,
    setScreeningAnswers,
    firstPartyConsent,
    setFirstPartyConsent,
    kitReadiness,
    notice,
    setNotice,
    resumeRecs,
    setResumeRecs,
    chosenResumeId,
    setChosenResumeId,
    matchingResumes,
    setMatchingResumes,
    manualApplyOpen,
    setManualApplyOpen,
    companion,
    hasAutoApply,
    eligibility,
    canApply,
    canOpenPosting,
    outOfCredits,
    creditsHeldByRuns,
    creditsUnavailableTitle,
    canSubmitKit,
    firstPartyJob,
    hasFirstPartyResume,
    requiredScreeningComplete,
    seedTargetJobInStudio,
    handleSave,
    handleMove,
    handleTailor,
    handleBuildKit,
    handleAssistedApply,
    handleAIApply: aiApplyEnabled ? handleAIApply : undefined,
    emailApply,
    handleFirstPartyApply,
  };
}
