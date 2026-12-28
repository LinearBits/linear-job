import type { JobDetail } from '@jobs/lib/types/jobTypes';
import type { JobSignalsBreakdown, JobSourceSighting } from '@jobs/shell/jobs/data/featuresApi';
import { cn } from '@/lib/utils/cn';
import { PostingBoards } from './CrossBoardPresenceCard';
import { PostingConfidence } from './PostingConfidenceCard';

/**
 * The job dialog rail's one evidence card: is the posting live (confidence,
 * advice) and which boards carry it. Each part hides itself when there is
 * nothing to say, and the fine print (dates, factors) lives in popovers.
 */
export function JobSignalsCard({
  job,
  signals = null,
  sightings = [],
  className,
}: {
  job: JobDetail;
  signals?: JobSignalsBreakdown | null;
  sightings?: readonly JobSourceSighting[];
  className?: string;
}) {
  return (
    <section
      aria-label="Posting signals"
      className={cn(
        'jobs-card grid divide-y divide-border-muted border-border-default bg-surface-100 p-4 [&>*+*]:pt-3 [&>*:not(:last-child)]:pb-3',
        className,
      )}
    >
      <PostingConfidence job={job} signals={signals} />
      <PostingBoards job={job} sightings={sightings} />
    </section>
  );
}
