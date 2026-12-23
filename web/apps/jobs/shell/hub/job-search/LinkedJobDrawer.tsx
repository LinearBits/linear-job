import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  createApplication,
  listApplicationsForJobs,
  matchJobs,
  updateApplication,
  type Application,
  type JobSummary,
} from '@jobs/shell/jobs/data/jobsApi';
import { listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import { trackerCardPath } from '@jobs/shell/pipeline/applications/applicationText';
import { useHubActiveResume } from '../resume-lab/hubActiveResumeStore';
import { JobDetailDrawer } from './JobDetailDrawer';

/**
 * One posting opened from a link (`/jobs/search?job=…`), with its tracker row and
 * match. A posting the Job Companion captured is private to the reader and has no
 * catalog page, so its link opens the pipeline record instead.
 */
export function LinkedJobDrawer({
  jobId,
  onClose,
  onSelectJob,
}: {
  jobId: string;
  onClose: () => void;
  onSelectJob: (id: string) => void;
}) {
  const { queryClient } = useAppRuntime();
  const signedIn = useSignedIn();
  const navigate = useNavigate();
  const chosenResumeId = useHubActiveResume();
  const [appOverride, setAppOverride] = useState<{
    jobId: string;
    app: Application | null;
  } | null>(null);

  const resumesQuery = useQuery(
    {
      queryKey: ['jobs', 'linked-drawer', 'resumes'],
      enabled: signedIn,
      queryFn: async () => {
        const result = await listResumesResult();
        return result.ok ? result.data : null;
      },
      staleTime: 0,
      retry: false,
    },
    queryClient,
  );
  const resumeId = useMemo(() => {
    if (!signedIn || !resumesQuery.data) return null;
    const chosen = resumesQuery.data.find((resume) => resume.id === chosenResumeId);
    return (chosen ?? resumesQuery.data[0])?.id ?? null;
  }, [chosenResumeId, resumesQuery.data, signedIn]);

  const appQuery = useQuery(
    {
      queryKey: ['jobs', 'linked-drawer', 'application', jobId],
      enabled: signedIn,
      queryFn: () => listApplicationsForJobs([jobId]),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );
  const fetchedRow =
    signedIn && appQuery.isFetched
      ? (appQuery.data?.find((candidate) => candidate.jobId === jobId) ?? null)
      : null;
  const extensionRow = fetchedRow?.job?.source === 'extension' ? fetchedRow : null;

  useEffect(() => {
    if (!extensionRow) return;
    void navigate(trackerCardPath(extensionRow.id), { replace: true });
  }, [extensionRow, navigate]);

  const matchQuery = useQuery(
    {
      queryKey: ['jobs', 'linked-drawer', 'match', resumeId, jobId],
      enabled: Boolean(resumeId),
      queryFn: async () => {
        const matches = await matchJobs(resumeId!, [jobId]);
        return matches?.[jobId] ?? null;
      },
      staleTime: 0,
      retry: false,
    },
    queryClient,
  );

  const application = appOverride?.jobId === jobId ? appOverride.app : fetchedRow;
  const setApplication = (app: Application | null) => setAppOverride({ jobId, app });
  const match = resumeId ? (matchQuery.data ?? null) : null;

  if (signedIn && (!appQuery.isFetched || extensionRow)) return null;
  return (
    <JobDetailDrawer
      jobId={jobId}
      match={match}
      application={application}
      activeResumeId={resumeId}
      canWrite={signedIn}
      onClose={onClose}
      onSelectJob={onSelectJob}
      onSave={async (id) => {
        const result = await createApplication(id);
        if (!result.ok) return result.error;
        setApplication(result.data);
        return null;
      }}
      onMove={async (id, status) => {
        const result = await updateApplication(id, { status });
        if (!result.ok) return result.error;
        setApplication(result.data);
        return null;
      }}
      onLinkVariant={async (id, resumeVariantId) => {
        const result = await updateApplication(id, { resumeVariantId });
        if (!result.ok) return result.error;
        setApplication(result.data);
        return null;
      }}
      onPrepareInterview={(job: JobSummary) => {
        const query = new URLSearchParams({ jobId: job.id, title: job.title });
        if (job.companyName) query.set('company', job.companyName);
        if (resumeId) query.set('resumeId', resumeId);
        void navigate(`${JOBS_PATHS.mockInterviews}?${query}`);
      }}
      onOpenResumes={() => void navigate(JOBS_PATHS.resumes)}
      onApplicationUpdated={setApplication}
    />
  );
}
