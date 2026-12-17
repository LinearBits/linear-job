import type { JobDetail } from '@jobs/lib/types/jobTypes';
import type {
  CompBenchmarkResult,
  JobSignalsBreakdown,
  JobSourceSighting,
  JobSponsorshipAnalysis,
} from '@jobs/shell/jobs/data/featuresApi';
import { cn } from '@/lib/utils/cn';
import { PayVsMarket, PostingBoards } from './CrossBoardPresenceCard';
import { PostingConfidence } from './PostingConfidenceCard';

const SPONSORSHIP_COPY: Record<JobSponsorshipAnalysis['status'], string> = {
  yes: 'Offered',
  no: 'Not offered',
  unspecified: 'Not stated',
};

function VisaSponsorship({ sponsorship }: { sponsorship: JobSponsorshipAnalysis }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-[-0.01em] text-ink">Visa sponsorship</h3>
        <span
          className={cn(
            'shrink-0 text-[length:var(--fs-xs)] font-medium',
            sponsorship.status === 'yes'
              ? 'text-good'
              : sponsorship.status === 'no'
                ? 'text-warn'
                : 'text-ink3',
          )}
        >
          {SPONSORSHIP_COPY[sponsorship.status]}
        </span>
      </div>
      {sponsorship.summary ? (
        <p className="mt-1 text-[length:var(--fs-xs)] leading-5 text-ink3">{sponsorship.summary}</p>
      ) : null}
      {sponsorship.flags.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {sponsorship.flags.map((flag) => (
            <span key={flag.code} title={flag.explanation} className="jobs-tag">
              {flag.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The job dialog rail's one evidence card: is the posting live (confidence,
 * advice), how its pay compares, which boards carry it and whether it
 * sponsors visas. Each part hides itself when there is nothing to say, and the
 * fine print (dates, percentiles, factors) lives in popovers.
 */
export function JobSignalsCard({
  job,
  signals = null,
  sponsorship = null,
  sightings = [],
  compBenchmark = null,
  className,
}: {
  job: JobDetail;
  signals?: JobSignalsBreakdown | null;
  sponsorship?: JobSponsorshipAnalysis | null;
  sightings?: readonly JobSourceSighting[];
  compBenchmark?: CompBenchmarkResult | null;
  className?: string;
}) {
  const showVisa =
    sponsorship && (sponsorship.status !== 'unspecified' || sponsorship.flags.length > 0);
  return (
    <section
      aria-label="Posting signals"
      className={cn(
        'jobs-card grid divide-y divide-border-muted border-border-default bg-surface-100 p-4 [&>*+*]:pt-3 [&>*:not(:last-child)]:pb-3',
        className,
      )}
    >
      <PostingConfidence job={job} signals={signals} />
      <PayVsMarket job={job} compBenchmark={compBenchmark} />
      <PostingBoards job={job} sightings={sightings} />
      {showVisa ? <VisaSponsorship sponsorship={sponsorship} /> : null}
    </section>
  );
}
