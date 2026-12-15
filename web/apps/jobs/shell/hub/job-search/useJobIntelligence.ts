import { useEffect, useState } from 'react';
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
  const [sightings, setSightings] = useState<JobSourceSighting[]>([]);
  const [signals, setSignals] = useState<JobSignalsBreakdown | null>(null);
  const [sponsorship, setSponsorship] = useState<JobSponsorshipAnalysis | null>(null);
  const [similar, setSimilar] = useState<SimilarJobItem[]>([]);
  const [compBenchmark, setCompBenchmark] = useState<CompBenchmarkResult | null>(null);

  const jobId = job?.id ?? null;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setSightings([]);
    setSignals(null);
    setSponsorship(null);
    setSimilar([]);
    if (!jobId) return;

    function load<T>(request: Promise<T>, apply: (value: T) => void) {
      void request.then(
        (value) => {
          if (!signal.aborted) apply(value);
        },
        () => {},
      );
    }

    load(listJobSourceSightings(jobId, signal), (result) => setSightings(result?.sources ?? []));
    load(getJobSignals(jobId, signal), setSignals);
    load(getJobSponsorship(jobId, signal), setSponsorship);
    load(listSimilarJobs(jobId, 8, signal), (items) => setSimilar(items ?? []));

    return () => {
      controller.abort();
    };
  }, [jobId]);

  const roleCategory = job?.roleCategory;
  const country = job?.country;
  const seniority = job?.seniority;
  const currency = job?.salaryCurrency || 'USD';
  const offered = job ? benchmarkedPay(job).offered : undefined;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setCompBenchmark(null);
    if (!jobId) return;
    void getCompBenchmark(
      {
        ...(roleCategory ? { roleCategory } : {}),
        ...(country ? { country } : {}),
        ...(seniority ? { seniority } : {}),
        currency,
        ...(offered != null && offered > 0 ? { offered } : {}),
      },
      signal,
    ).then(
      (result) => {
        if (!signal.aborted) setCompBenchmark(result);
      },
      () => {},
    );
    return () => {
      controller.abort();
    };
  }, [jobId, roleCategory, country, seniority, currency, offered]);

  return { sightings, signals, sponsorship, compBenchmark, similar };
}
