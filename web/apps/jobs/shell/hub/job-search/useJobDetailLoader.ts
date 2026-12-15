import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchJob,
  jobSummaryAsDetail,
  type FetchJobReason,
  type JobDetail,
  type JobSummary,
} from '@jobs/shell/jobs/data/jobsApi';
import { getApplicantProfile, type ApplicantProfile } from '../auto-apply/autoApplyApi';

type LoadOptions = {
  includeApplicantProfile: boolean;
};

export function useJobDetailLoader({
  jobId,
  summary,
  canWrite,
  guestSave,
}: {
  jobId: string;
  summary?: JobSummary | null | undefined;
  canWrite: boolean;
  guestSave: boolean;
}) {
  const [job, setJob] = useState<JobDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<FetchJobReason | null>(null);
  const [applicantProfile, setApplicantProfile] = useState<ApplicantProfile | null>(null);
  const requestIdRef = useRef(0);
  const summaryRef = useRef(summary);
  const fallbackSummaryRef = useRef(summary);
  summaryRef.current = summary;

  const load = useCallback(
    async ({ includeApplicantProfile }: LoadOptions) => {
      const requestId = ++requestIdRef.current;
      const currentSummary = summaryRef.current;
      const summaryJob = currentSummary ? jobSummaryAsDetail(currentSummary) : null;
      fallbackSummaryRef.current = currentSummary;
      setLoading(true);
      setLoadError(null);
      setJob(summaryJob);

      const profileAllowed = includeApplicantProfile && canWrite && !guestSave;
      if (includeApplicantProfile && !profileAllowed) setApplicantProfile(null);

      const [result, profile] = await Promise.all([
        fetchJob(jobId),
        profileAllowed ? getApplicantProfile().catch(() => null) : Promise.resolve(null),
      ]);

      if (requestId !== requestIdRef.current) return;
      if (result.ok) {
        setJob(result.job);
      } else {
        const latestSummary = summaryRef.current;
        fallbackSummaryRef.current = latestSummary;
        setJob(latestSummary ? jobSummaryAsDetail(latestSummary) : null);
        setLoadError(result.reason);
      }
      if (includeApplicantProfile) setApplicantProfile(profile);
      setLoading(false);
    },
    [canWrite, guestSave, jobId],
  );

  useEffect(() => {
    void load({ includeApplicantProfile: true });
    return () => {
      requestIdRef.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (!loadError || summary === fallbackSummaryRef.current) return;
    fallbackSummaryRef.current = summary;
    setJob(summary ? jobSummaryAsDetail(summary) : null);
  }, [loadError, summary]);

  const reload = useCallback(() => load({ includeApplicantProfile: false }), [load]);

  return { applicantProfile, job, loadError, loading, reload };
}
