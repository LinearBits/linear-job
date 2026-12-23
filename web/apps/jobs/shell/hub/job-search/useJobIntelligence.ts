import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  getCompBenchmark,
  getJobSignals,
  getJobSponsorship,
  listJobSourceSightings,
  listSimilarJobs,
  type CompBenchmarkResult,
  type JobSignalsBreakdown,
  type JobSourceSighting,
  type JobSponsorshipAnalysis,
  type SimilarJobItem,
} from '@jobs/shell/jobs/data/featuresApi';
import type { JobDetail } from '@jobs/lib/types/jobTypes';

const EMPTY_SIGHTINGS: JobSourceSighting[] = [];
const EMPTY_SIMILAR: SimilarJobItem[] = [];

/** Evidence about one role that the job dialog's rail and posting column share. */
export interface JobIntelligence {
  sightings: JobSourceSighting[];
  signals: JobSignalsBreakdown | null;
  sponsorship: JobSponsorshipAnalysis | null;
  /** Pay percentiles for the role's category, country and level (null until loaded). */
  compBenchmark: CompBenchmarkResult | null;
  similar: SimilarJobItem[];
}

/** The pay a benchmark compares: the posting's maximum when stated, else its minimum. */
function benchmarkedPay(job: Pick<JobDetail, 'salaryMin' | 'salaryMax'>): {
  offered: number | undefined;
  basis: 'maximum' | 'minimum';
} {
  const hasMaximum = (job.salaryMax ?? 0) > 0;
  return {
    offered: (hasMaximum ? job.salaryMax : job.salaryMin) ?? undefined,
    basis: hasMaximum ? 'maximum' : 'minimum',
  };
}

const titleKey = (title: string, company: string) =>
  `${title.trim().toLowerCase()}|${company.trim().toLowerCase()}`;

/**
 * Similar roles worth opening: never the role itself, nor its reposts under the
 * same title at the same company, and each title/company pair once.
 */
export function distinctSimilarRoles(
  job: Pick<JobDetail, 'id' | 'title' | 'companyName'>,
  similar: readonly SimilarJobItem[],
): SimilarJobItem[] {
  const seen = new Set([titleKey(job.title, job.companyName)]);
  const out: SimilarJobItem[] = [];
  for (const item of similar) {
    if (item.id === job.id) continue;
    const key = titleKey(item.title, item.companyName);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Loads a role's evidence — board sightings, freshness signals, sponsorship,
 * pay percentiles and similar roles — once per role. Every request fails
 * quietly: a missing endpoint just leaves its section out. Pass `null` to skip.
 */
export function useJobIntelligence(job: JobDetail | null): JobIntelligence {
  const { queryClient } = useAppRuntime();
  const jobId = job?.id ?? null;
  const enabled = Boolean(jobId);

  const sightingsQuery = useQuery(
    {
      queryKey: ['jobs', 'intelligence', 'sightings', jobId],
      enabled,
      queryFn: ({ signal }) => listJobSourceSightings(jobId!, signal).catch(() => null),
      retry: false,
    },
    queryClient,
  );
  const signalsQuery = useQuery(
    {
      queryKey: ['jobs', 'intelligence', 'signals', jobId],
      enabled,
      queryFn: ({ signal }) => getJobSignals(jobId!, signal).catch(() => null),
      retry: false,
    },
    queryClient,
  );
  const sponsorshipQuery = useQuery(
    {
      queryKey: ['jobs', 'intelligence', 'sponsorship', jobId],
      enabled,
      queryFn: ({ signal }) => getJobSponsorship(jobId!, signal).catch(() => null),
      retry: false,
    },
    queryClient,
  );
  const similarQuery = useQuery(
    {
      queryKey: ['jobs', 'intelligence', 'similar', jobId],
      enabled,
      queryFn: ({ signal }) => listSimilarJobs(jobId!, 8, signal).catch(() => null),
      retry: false,
    },
    queryClient,
  );

  const roleCategory = job?.roleCategory;
  const country = job?.country;
  const seniority = job?.seniority;
  const currency = job?.salaryCurrency || 'USD';
  const offered = job ? benchmarkedPay(job).offered : undefined;
  const compBenchmarkQuery = useQuery(
    {
      queryKey: [
        'jobs',
        'intelligence',
        'comp-benchmark',
        jobId,
        roleCategory,
        country,
        seniority,
        currency,
        offered,
      ],
      enabled,
      queryFn: ({ signal }) =>
        getCompBenchmark(
          {
            ...(roleCategory ? { roleCategory } : {}),
            ...(country ? { country } : {}),
            ...(seniority ? { seniority } : {}),
            currency,
            ...(offered != null && offered > 0 ? { offered } : {}),
          },
          signal,
        ).catch(() => null),
      retry: false,
    },
    queryClient,
  );

  return {
    sightings: enabled ? (sightingsQuery.data?.sources ?? EMPTY_SIGHTINGS) : EMPTY_SIGHTINGS,
    signals: enabled ? (signalsQuery.data ?? null) : null,
    sponsorship: enabled ? (sponsorshipQuery.data ?? null) : null,
    compBenchmark: enabled ? (compBenchmarkQuery.data ?? null) : null,
    similar: enabled ? (similarQuery.data ?? EMPTY_SIMILAR) : EMPTY_SIMILAR,
  };
}
