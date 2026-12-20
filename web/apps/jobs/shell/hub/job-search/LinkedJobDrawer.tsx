import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  createApplication,
  listApplicationsForJobs,
  matchJobs,
  updateApplication,
  type Application,
  type JobMatch,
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
  const signedIn = useSignedIn();
  const navigate = useNavigate();
  const chosenResumeId = useHubActiveResume();
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  const [resolvedFor, setResolvedFor] = useState<string | null>(null);
  const [match, setMatch] = useState<JobMatch | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    void listResumesResult().then((result) => {
      if (!alive || !result.ok) return;
      const chosen = result.data.find((resume) => resume.id === chosenResumeId);
      setResumeId((chosen ?? result.data[0])?.id ?? null);
    });
    return () => {
      alive = false;
    };
  }, [chosenResumeId, signedIn]);

  useEffect(() => {
    setApplication(null);
    if (!signedIn) return;
    let alive = true;
    void listApplicationsForJobs([jobId]).then((rows) => {
      if (!alive) return;
      const row = rows?.find((candidate) => candidate.jobId === jobId) ?? null;
      if (row?.job?.source === 'extension') {
        void navigate(trackerCardPath(row.id), { replace: true });
        return;
      }
      setApplication(row);
      setResolvedFor(jobId);
    });
    return () => {
      alive = false;
    };
  }, [jobId, navigate, signedIn]);

  useEffect(() => {
    setMatch(null);
    if (!resumeId) return;
    let alive = true;
    void matchJobs(resumeId, [jobId]).then((matches) => {
      if (alive) setMatch(matches?.[jobId] ?? null);
    });
    return () => {
      alive = false;
    };
  }, [jobId, resumeId]);

  if (signedIn && resolvedFor !== jobId) return null;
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
