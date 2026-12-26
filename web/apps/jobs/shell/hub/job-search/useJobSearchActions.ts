import { useCallback, useEffect, useState, type MutableRefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { track } from '@/lib/analytics/track';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useToast } from '@linearbits/shared/ui/toast';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  AI_APPLY_CHANGED_EVENT,
  companionWakeAction,
  dispatchAIApply,
  formatDispatchToast,
  isAIApplyUpgradeError,
} from '@jobs/shell/apply/ai-apply/aiApplyActions';
import { getAIApplyOpenApplications } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { useCompanionBridge } from '../shared/useCompanionBridge';
import {
  createApplication,
  deleteApplication,
  fetchJob,
  updateApplication,
  type Application,
  type ApplicationStatus,
  type JobSummary,
} from '@jobs/shell/jobs/data/jobsApi';
import {
  createGuestApplication,
  deleteGuestApplication,
  guestApplicationToApi,
  updateGuestApplication,
} from '@jobs/store/guestPersistence';
import { aiApplyEligible } from './JobCardMoreMenu';

const OPEN_RUNS_QUERY_KEY = ['jobs', 'ai-apply-open-applications'] as const;

async function fetchPosting(jobId: string): Promise<JobSummary | null> {
  const fetched = await fetchJob(jobId);
  return fetched.ok ? fetched.job : null;
}

export function useJobSearchActions({
  signedIn,
  canTriggerAIApply,
  aiApplyPlan,
  aiApplyEnabledForUser,
  aiApplyUpgradeAvailable,
  startAIApplyUpgrade,
  matchedResumeId,
  findJob,
  applicationsRef,
  applicationsByJobRef,
  upsertApplication,
  shiftApplicationCounts,
  refreshProductData,
  refreshGuestApplications,
  setApplications,
  setSelectedJobId,
  setScheduleJob,
}: {
  signedIn: boolean;
  canTriggerAIApply: boolean;
  aiApplyPlan: 'granted' | 'locked';
  aiApplyEnabledForUser: boolean;
  aiApplyUpgradeAvailable: boolean;
  startAIApplyUpgrade: () => void;
  matchedResumeId: string | null;
  findJob: (jobId: string) => JobSummary | null;
  applicationsRef: MutableRefObject<Application[]>;
  applicationsByJobRef: MutableRefObject<Map<string, Application>>;
  upsertApplication: (app: Application) => void;
  shiftApplicationCounts: (before: Application | undefined, after: Application | undefined) => void;
  refreshProductData: () => void;
  refreshGuestApplications: () => void;
  setApplications: React.Dispatch<React.SetStateAction<Application[]>>;
  setSelectedJobId: (id: string | null, replace?: boolean) => void;
  setScheduleJob: (job: JobSummary | null) => void;
}) {
  const { queryClient } = useAppRuntime();
  const navigate = useNavigate();
  const { push: toast } = useToast();
  const companion = useCompanionBridge();
  const [aiQueuedAppIds, setAiQueuedAppIds] = useState<Set<string>>(() => new Set());
  const [aiApplyingJobId, setAiApplyingJobId] = useState<string | null>(null);

  /**
   * Saves one role without a confirmation; bulk saves confirm once for the
   * batch. `created` is false when the role was already in the tracker.
   */
  const saveJobDetailed = useCallback(
    async (jobId: string): Promise<{ error: string | null; created: boolean }> => {
      let created = true;
      if (signedIn) {
        const res = await createApplication(jobId);
        if (!res.ok) return { error: res.error, created: false };
        created = res.created !== false;
        const before = applicationsRef.current.find((a) => a.id === res.data.id);
        // An existing row outside the loaded page has an unknown prior status.
        if (created || before) shiftApplicationCounts(before, res.data);
        upsertApplication(res.data);
      } else {
        const job = findJob(jobId) ?? (await fetchPosting(jobId));
        if (!job) return { error: 'Could not load this role. Try again.', created: false };
        created = !applicationsByJobRef.current.has(jobId);
        upsertApplication(guestApplicationToApi(createGuestApplication(job)));
      }
      track('jobs_job_save', { signed_in: signedIn ? 'yes' : 'no' });
      return { error: null, created };
    },
    [
      applicationsByJobRef,
      applicationsRef,
      signedIn,
      upsertApplication,
      findJob,
      shiftApplicationCounts,
    ],
  );

  const saveJob = useCallback(
    async (jobId: string): Promise<string | null> => (await saveJobDetailed(jobId)).error,
    [saveJobDetailed],
  );

  const confirmSaved = useCallback(
    (count: number) => {
      const what = count === 1 ? 'Role saved' : `${count} roles saved`;
      toast(signedIn ? `${what} to your tracker` : `${what} on this device`, 'good', {
        label: 'View tracker',
        onClick: () => void navigate(JOBS_PATHS.pipeline),
      });
    },
    [navigate, signedIn, toast],
  );

  const handleSaveJob = useCallback(
    async (jobId: string): Promise<string | null> => {
      const { error, created } = await saveJobDetailed(jobId);
      if (error) return error;
      if (created) confirmSaved(1);
      else toast('Already in your tracker', 'info');
      return null;
    },
    [confirmSaved, saveJobDetailed, toast],
  );

  const handleMoveApplication = useCallback(
    async (id: string, status: ApplicationStatus): Promise<string | null> => {
      if (signedIn) {
        const res = await updateApplication(id, { status });
        if (!res.ok) return res.error;
        shiftApplicationCounts(
          applicationsRef.current.find((a) => a.id === id),
          res.data,
        );
        upsertApplication(res.data);
        return null;
      }
      const updated = updateGuestApplication(id, { status });
      if (!updated) return 'Could not update — try again.';
      upsertApplication(guestApplicationToApi(updated));
      return null;
    },
    [applicationsRef, signedIn, upsertApplication, shiftApplicationCounts],
  );

  const handleLinkVariant = useCallback(
    async (id: string, resumeVariantId: string): Promise<string | null> => {
      if (signedIn) {
        const res = await updateApplication(id, { resumeVariantId });
        if (!res.ok) return res.error;
        upsertApplication(res.data);
        return null;
      }
      const updated = updateGuestApplication(id, { resumeVariantId });
      if (!updated) return 'Could not link résumé — try again.';
      upsertApplication(guestApplicationToApi(updated));
      return null;
    },
    [signedIn, upsertApplication],
  );

  const handleDeleteApplication = useCallback(
    async (id: string): Promise<boolean> => {
      if (signedIn) {
        const ok = await deleteApplication(id);
        if (ok) {
          shiftApplicationCounts(
            applicationsRef.current.find((a) => a.id === id),
            undefined,
          );
          setApplications((prev) => prev.filter((a) => a.id !== id));
        }
        return ok;
      }
      const ok = deleteGuestApplication(id);
      if (ok) refreshGuestApplications();
      return ok;
    },
    [applicationsRef, signedIn, refreshGuestApplications, shiftApplicationCounts, setApplications],
  );

  const handleUnsaveJob = useCallback(
    async (id: string): Promise<string | null> => {
      if (!(await handleDeleteApplication(id))) return 'Could not remove — try again.';
      toast('Removed from your tracker', 'info');
      return null;
    },
    [handleDeleteApplication, toast],
  );

  const openRunsQuery = useQuery(
    {
      queryKey: OPEN_RUNS_QUERY_KEY,
      enabled: aiApplyEnabledForUser,
      queryFn: async () => {
        const items = await getAIApplyOpenApplications();
        return new Map(items.map((item) => [item.applicationId, item]));
      },
      staleTime: 0,
      retry: false,
    },
    queryClient,
  );

  useEffect(() => {
    if (!aiApplyEnabledForUser) {
      setAiQueuedAppIds(new Set());
      return;
    }
    if (openRunsQuery.data) {
      setAiQueuedAppIds(new Set(openRunsQuery.data.keys()));
    }
  }, [aiApplyEnabledForUser, openRunsQuery.data, openRunsQuery.dataUpdatedAt]);

  useEffect(() => {
    if (!aiApplyEnabledForUser) return;
    const syncOpenRuns = () => {
      void queryClient.invalidateQueries({ queryKey: OPEN_RUNS_QUERY_KEY });
    };
    window.addEventListener(AI_APPLY_CHANGED_EVENT, syncOpenRuns);
    return () => window.removeEventListener(AI_APPLY_CHANGED_EVENT, syncOpenRuns);
  }, [aiApplyEnabledForUser, queryClient]);

  const handleQuickAIApply = useCallback(
    async (job: JobSummary) => {
      if (!canTriggerAIApply || aiApplyingJobId) return;
      const existing = applicationsByJobRef.current.get(job.id);
      if (!aiApplyEligible(job, existing ?? null)) return;
      if (aiApplyPlan === 'locked') {
        if (aiApplyUpgradeAvailable) startAIApplyUpgrade();
        else toast('AI Apply is a Pro feature. Upgrade to Pro to automate applications.', 'info');
        return;
      }
      setAiApplyingJobId(job.id);
      try {
        const res = await dispatchAIApply({
          ...(existing ? { applicationIds: [existing.id] } : { jobIds: [job.id] }),
          autoEnableIfPaused: true,
          bridge: companion,
        });
        const queuedRun = res.queued[0];
        if (queuedRun) {
          setAiQueuedAppIds((prev) => {
            const next = new Set(prev);
            next.add(queuedRun.applicationId);
            return next;
          });
          if (!existing || queuedRun.status === 'submitted') {
            refreshProductData();
          }
        }
        const summary = formatDispatchToast(res);
        const wake = companionWakeAction(res.wakeOutcome, companion, (text, ok, again) =>
          toast(text, ok ? 'good' : 'bad', again && { label: again.label, onClick: again.run }),
        );
        toast(
          summary.text,
          summary.tone === 'bad' ? 'bad' : 'good',
          wake
            ? { label: wake.label, onClick: wake.run }
            : res.queued.length > 0
              ? { label: 'AI Apply', onClick: () => void navigate(JOBS_PATHS.applyAI) }
              : undefined,
        );
      } catch (err) {
        if (isAIApplyUpgradeError(err) && aiApplyUpgradeAvailable) {
          startAIApplyUpgrade();
        } else {
          toast(err instanceof Error ? err.message : 'AI Apply failed', 'bad');
        }
      } finally {
        setAiApplyingJobId(null);
      }
    },
    [
      aiApplyingJobId,
      aiApplyPlan,
      aiApplyUpgradeAvailable,
      applicationsByJobRef,
      canTriggerAIApply,
      companion,
      navigate,
      refreshProductData,
      startAIApplyUpgrade,
      toast,
    ],
  );

  // Practice happens in Learn's Live Interview Rooms.
  const handlePrepareInterview = useCallback(
    (job: JobSummary) => {
      setSelectedJobId(null);
      const q = new URLSearchParams();
      if (job.id) q.set('jobId', job.id);
      if (job.title) q.set('title', job.title);
      if (job.companyName) q.set('company', job.companyName);
      if (matchedResumeId) q.set('resumeId', matchedResumeId);
      const qs = q.toString();
      void navigate(qs ? `${JOBS_PATHS.mockInterviews}?${qs}` : JOBS_PATHS.mockInterviews);
    },
    [matchedResumeId, navigate, setSelectedJobId],
  );

  // Open the in-app scheduling drawer for this job (find-or-create the interview
  // link there — no redirect out, no duplicate event types per click).
  const handleScheduleMeeting = useCallback(
    (job: JobSummary) => {
      setScheduleJob(job);
    },
    [setScheduleJob],
  );

  return {
    aiQueuedAppIds,
    aiApplyingJobId,
    saveJob,
    confirmSaved,
    handleSaveJob,
    handleMoveApplication,
    handleLinkVariant,
    handleUnsaveJob,
    handleQuickAIApply,
    handlePrepareInterview,
    handleScheduleMeeting,
  };
}
