import { useCallback, useEffect, useState } from 'react';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import {
  setHubActiveResume,
  useHubActiveResume,
} from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';

/**
 * The résumé the deck scores against, defaulting to the newest one.
 */
export function useDeckResume(): {
  resumes: ResumeSummary[];
  resumeId: string | null;
  setResumeId: (id: string) => void;
  loading: boolean;
  error: string | null;
  retry: () => void;
} {
  const active = useHubActiveResume();
  const [resumes, setResumes] = useState<ResumeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    listResumesResult()
      .then((result) => {
        if (!alive) return;
        if (result.ok) setResumes(result.data);
        else setError(result.error || 'Could not load your résumés');
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : 'Could not load your résumés');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const known = resumes.some((resume) => resume.id === active);
  // `/api/resumes` lists newest first — the same résumé autopilot matches against.
  const resumeId = known ? active : (resumes[0]?.id ?? null);
  return { resumes, resumeId, setResumeId: setHubActiveResume, loading, error, retry };
}
