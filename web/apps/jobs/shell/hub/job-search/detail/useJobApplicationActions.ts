import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { track } from '@/lib/analytics/track';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useEntitlements } from '@/hooks/useEntitlements';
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
import {
  applyByEmail,
  buildApplicationKit,
  getCredits,
  listAnswers,
  listCoverLetters,
  submitApplication,
  type Answer,
  type CoverLetter,
  type JobsCredits,
  type KitReadiness,
} from '../../auto-apply/autoApplyApi';
import {
  dispatchAIApply,
  formatDispatchToast,
  isAIApplyUpgradeError,
} from '@jobs/shell/apply/ai-apply/aiApplyActions';
import type { ResumeRecommendation } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { outOfCreditsTitle } from '@jobs/shell/hub/shared/creditsRefill';
import { quickPairCompanion } from '@jobs/shell/hub/shared/quickPairCompanion';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { notifyCreditsChanged, useCreditsVersion } from '@jobs/shell/hub/shared/creditsSignal';
import {
  hasScreeningAnswer,
  isMailNotConfigured,
  screeningQuestionKey,
  screeningQuestionText,
  type ScreeningAnswerValue,
} from '../jobApplyScreening';
import type { JobDrawerNotice } from './jobDetailHelpers';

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
  const [credits, setCredits] = useState<JobsCredits | null>(null);
  const creditsVersion = useCreditsVersion();
  const creditApplicationId = application?.id;
  const [coverLetters, setCoverLetters] = useState<CoverLetter[]>([]);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [selectedCoverLetterId, setSelectedCoverLetterId] = useState('');
  const [selectedAnswerIds, setSelectedAnswerIds] = useState<string[]>([]);
  const [screeningAnswers, setScreeningAnswers] = useState<Record<string, ScreeningAnswerValue>>(
    {},
  );
  const [firstPartyConsent, setFirstPartyConsent] = useState(false);
  const [kitReadiness, setKitReadiness] = useState<KitReadiness | null>(null);
  const [notice, setNotice] = useState<JobDrawerNotice | null>(null);
  const [resumeRecs, setResumeRecs] = useState<ResumeRecommendation[] | null>(null);
  const [chosenResumeId, setChosenResumeId] = useState<string>('');
  const [matchingResumes, setMatchingResumes] = useState(false);
  const [manualApplyOpen, setManualApplyOpen] = useState(false);

  const companion = useCompanionBridge();
  const { can } = useEntitlements();
  const hasAutoApply = can('auto_apply');
  const { startUpgrade: startAIApplyUpgrade, available: aiApplyUpgradeAvailable } =
    useUpgradeCheckout('auto_apply', 'job-drawer');

  const eligibility = job ? jobEligibility(job) : null;
  const canApply = eligibility?.canApply === true;
  const canOpenPosting = !!job && canApply && !!job.applyUrl && isSafeHttpUrl(job.applyUrl);
  const creditsUnlimited = credits?.unlimited === true;
  const outOfCredits = !creditsUnlimited && (credits?.availableBalance ?? credits?.balance) === 0;
  const creditsHeldByRuns = outOfCredits && (credits?.balance ?? 0) > 0;
  const creditsUnavailableTitle = outOfCreditsTitle(credits?.monthlyAllowance, creditsHeldByRuns);
  const readinessComplete =
    !kitReadiness || (kitReadiness.total > 0 && kitReadiness.ready === kitReadiness.total);
  const canSubmitKit = Boolean(application?.kitReady && readinessComplete);
  const firstPartyJob = job?.applicationChannel === 'internal';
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

  const hasApplication = application != null;

  useEffect(() => {
    setNotice(null);
    setManualApplyOpen(false);
    setResumeRecs(null);
    setChosenResumeId('');
  }, [jobId]);

  useEffect(() => {
    if (!canWrite || guestSave || !hasApplication) return;
    let alive = true;
    void Promise.all([listCoverLetters(), listAnswers()])
      .then(([letters, ans]) => {
        if (!alive) return;
        setCoverLetters(letters);
        setAnswers(ans);
      })
      .catch(() => {
        /* kit builder falls back to no cover letter / default answers */
      });
    return () => {
      alive = false;
    };
  }, [canWrite, guestSave, hasApplication]);

  useEffect(() => {
    setKitReadiness(null);
  }, [application?.id]);

  useEffect(() => {
    moveQueueRef.current = { inFlight: false, next: null };
    setPendingStatus(null);
    setScreeningAnswers({});
    setFirstPartyConsent(false);
    setSelectedCoverLetterId('');
    setSelectedAnswerIds([]);
    setKitReadiness(null);
  }, [jobId]);

  const autoLetterJobRef = useRef<string | null>(null);
  useEffect(() => {
    if (!jobId || coverLetters.length === 0 || autoLetterJobRef.current === jobId) return;
    autoLetterJobRef.current = jobId;
    const pick =
      coverLetters.find((letter) => letter.id === application?.coverLetterId) ??
      coverLetters.find((letter) => letter.jobId === jobId);
    if (pick) setSelectedCoverLetterId(pick.id);
  }, [application?.coverLetterId, coverLetters, jobId]);

  useEffect(() => setCredits(null), [canWrite, creditApplicationId, guestSave]);

  useEffect(() => {
    if (!canWrite || guestSave || !creditApplicationId) return;
    let alive = true;
    void (async () => {
      try {
        const summary = await getCredits(creditApplicationId);
        if (alive) setCredits(summary);
      } catch {
        /* balance stays unknown — apply falls back to enabled */
      }
    })();
    return () => {
      alive = false;
    };
  }, [canWrite, creditApplicationId, creditsVersion, guestSave]);

  const toggleAnswerSelection = (id: string) => {
    setSelectedAnswerIds((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id],
    );
  };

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
    setSaving(true);
    const err = await onSave(jobId);
    setSaving(false);
    setNotice(err ? { kind: 'err', text: err } : null);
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
    setTailoring(true);
    setNotice(null);
    const focus = [job.title, job.department].filter(Boolean).join(' ').toLowerCase();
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
    setTailoring(false);
    if (!res.ok) {
      setNotice({ kind: 'err', text: res.error });
      return;
    }
    if (linked) {
      setNotice({ kind: 'err', text: linked });
      return;
    }
    if (job && activeResumeId) {
      writeTargetJob(activeResumeId, {
        role: job.title,
        company: job.companyName,
        description: job.description ?? '',
        focus: '',
        jobId: job.id,
        updatedAt: new Date().toISOString(),
      });
    }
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
              onOpenResumes();
            },
          }
        : {}),
    });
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
      const missing = result.readiness.items
        .filter((item) => item.status !== 'ready')
        .map((item) => item.label);
      setNotice(
        missing.length === 0
          ? { kind: 'ok', text: 'Application kit is complete and ready for your review.' }
          : {
              kind: 'todo',
              text: `Still missing: ${missing.join(', ')}. Add them in your Writing Kit, then rebuild the kit.`,
              actionLabel: 'Open Writing Kit',
              actionTo: JOBS_PATHS.applyProfile,
            },
      );
    } catch (err) {
      if (leftRole(forJob)) return;
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Kit build failed' });
    } finally {
      setKitBuilding(false);
    }
  };

  const creditsLeft = (balance: number) =>
    creditsUnlimited ? '' : ` — ${balance} application credit${balance === 1 ? '' : 's'} left`;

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
    const employerTab = window.open('about:blank', '_blank');
    if (!employerTab || employerTab.closed) {
      setNotice({ kind: 'err', text: 'Allow pop-ups for Jobs and try assisted apply again.' });
      return;
    }
    employerTab.opener = null;
    const forJob = jobId;
    applyInFlight.current = true;
    setApplying(true);
    setNotice(null);
    try {
      const res = await submitApplication(application.id);
      onApplicationUpdated?.(res.application);
      track('jobs_apply', { signed_in: 'yes' });
      const employerUrl = res.applyUrl && isSafeHttpUrl(res.applyUrl) ? res.applyUrl : job.applyUrl;
      if (!employerTab.closed) employerTab.location.replace(employerUrl);
      if (leftRole(forJob)) return;
      setNotice({
        kind: 'ok',
        text: 'Assisted apply recorded. Finish and submit the form on the employer’s site.',
      });
    } catch (err) {
      employerTab.close();
      if (leftRole(forJob)) return;
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Apply failed' });
    } finally {
      setApplying(false);
      applyInFlight.current = false;
    }
  };

  const handleAIApply = async () => {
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
      const run = res.queued[0];
      const skip = res.skipped[0];
      if (!run) {
        if (leftRole(forJob)) return;
        setNotice({
          kind: 'err',
          text: skip
            ? `AI Apply skipped this job: ${skip.reason}.`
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
      setNotice({
        kind: 'ok',
        text: toast.text,
        actionLabel: 'Open AI Apply',
        actionTo: JOBS_PATHS.applyAI,
        ...(res.wakeOutcome === 'needs_permission'
          ? {
              actionButtonLabel: 'Open Side Panel',
              onAction: () => void companion.openSidePanel().catch(() => undefined),
            }
          : res.wakeOutcome === 'needs_pair'
            ? {
                actionButtonLabel: 'Pair Chrome',
                onAction: () => {
                  void quickPairCompanion({ pairBrowser: companion.pairBrowser }).then((paired) => {
                    if (paired.ok) {
                      void companion.runAiApplyNow().catch(() => undefined);
                      setNotice({
                        kind: 'ok',
                        text: 'Paired Chrome and started AI Apply runner.',
                        actionLabel: 'Open AI Apply',
                        actionTo: JOBS_PATHS.applyAI,
                      });
                    } else {
                      setNotice({ kind: 'err', text: paired.error });
                    }
                  });
                },
              }
            : {}),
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

  const handleEmailApply = async () => {
    if (!job || !jobEligibility(job).canApply || application?.status !== 'saved') return;
    if (!canWrite || guestSave || !application || applying || applyInFlight.current) return;
    const forJob = jobId;
    applyInFlight.current = true;
    setApplying(true);
    setNotice(null);
    try {
      const res = await applyByEmail(application.id);
      onApplicationUpdated?.(res.application);
      notifyCreditsChanged();
      track('jobs_apply', { signed_in: 'yes' });
      if (leftRole(forJob)) return;
      setNotice({
        kind: 'ok',
        text: `Application emailed${creditsLeft(res.creditsBalance)}. Replies show up in Pipeline → Inbox.`,
      });
    } catch (err) {
      if (leftRole(forJob)) return;
      const raw = err instanceof Error ? err.message : 'Email apply failed';
      if (isMailNotConfigured(raw)) {
        setNotice({
          kind: 'mail-setup',
          text: 'Outbound mail is not configured. Ask an admin to set SMTP or Resend (SMTP_HOST / RESEND_API_KEY + SMTP_FROM). You can still use assisted apply to open the employer URL.',
        });
      } else {
        setNotice({ kind: 'err', text: raw });
      }
    } finally {
      setApplying(false);
      applyInFlight.current = false;
    }
  };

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
    handleAIApply,
    handleEmailApply,
    handleFirstPartyApply,
  };
}
