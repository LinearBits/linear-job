import { useCallback, useEffect, useState } from 'react';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { fetchApplicationsPage, type JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';

/**
 * The résumés and pipeline jobs a cover letter can be written from. Jobs come
 * from the candidate's own pipeline: those are the roles they are applying to.
 */
export function useApplyKitSources(): {
  resumes: ResumeSummary[];
  jobs: JobSummary[];
  loading: boolean;
  /** Set when the résumés or the tracked jobs could not be read. */
  error: string | null;
  retry: () => void;
} {
  const signedIn = useSignedIn();
  const [resumes, setResumes] = useState<ResumeSummary[]>([]);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!signedIn) {
      setLoading(false);
      return;
    }
    let alive = true;
    setError(null);
    void Promise.all([
      listResumesResult().catch(() => null),
      fetchApplicationsPage(100).catch(() => null),
    ]).then(([resumeResult, page]) => {
      if (!alive) return;
      const failed: string[] = [];
      if (resumeResult?.ok) setResumes(resumeResult.data);
      else failed.push('your résumés');
      if (page) {
        const seen = new Set<string>();
        setJobs(
          page.applications.flatMap((app) => {
            if (!app.job || seen.has(app.job.id)) return [];
            seen.add(app.job.id);
            return [app.job];
          }),
        );
      } else {
        failed.push('your tracked jobs');
      }
      setError(failed.length > 0 ? `Could not load ${failed.join(' or ')}.` : null);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [signedIn, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return { resumes, jobs, loading, error, retry };
}
