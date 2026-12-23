import {
  BookmarkPlusIcon,
  ExternalLinkIcon,
  Loader2Icon,
  TrophyIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { jobEligibility } from '@jobs/shell/jobs/data/jobEligibility';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { statusLabel } from '../applications/pipelineMeta';
import {
  companionCanOpenJob,
  isPlainPrimaryClick,
  jobCompanionHandoff,
  openJobWithCompanion,
} from '../shared/companionCapabilities';
import { useCompanionBridge } from '../shared/useCompanionBridge';
import { daysSince } from '@jobs/lib/format';

export const GHOST_TONE = {
  high: 'text-bad',
  med: 'text-warn',
  low: 'text-good',
} as const;

/** "today" / "3d ago" for a timestamp, "—" when the source never sent one. */
export function ageLabel(iso: string | undefined): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  const days = daysSince(iso);
  return days === 0 ? 'today' : `${days}d ago`;
}

/** A vertical label + a value per compared job, with optional "winner" highlight. */
export function CompareRow({
  label,
  icon: Icon,
  jobs,
  render,
  bestId,
  bestHint,
}: {
  label: string;
  icon: LucideIcon;
  jobs: JobSummary[];
  render: (job: JobSummary) => React.ReactNode;
  bestId?: string | null;
  bestHint?: string;
}) {
  return (
    <>
      <div className="sticky start-0 z-10 flex items-center gap-1.5 border-t border-[var(--jobs-hairline)] bg-panel px-3 py-2 text-[length:var(--fs-xs)] font-medium text-ink3">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="wrap-anywhere">{label}</span>
      </div>
      {jobs.map((job) => {
        const best = bestId === job.id;
        return (
          <div
            key={job.id}
            className={cn(
              'min-w-0 border-s border-t border-[var(--jobs-hairline)] px-3 py-2 text-[length:var(--fs-sm)] text-ink2',
              best && 'font-medium text-ink',
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {render(job)}
              {best && (
                <span className="ml-auto inline-flex shrink-0 items-center" title={bestHint}>
                  <TrophyIcon className="h-3.5 w-3.5 text-good" aria-hidden />
                  <span className="sr-only">{bestHint}</span>
                </span>
              )}
            </span>
          </div>
        );
      })}
    </>
  );
}

export function CompareActionsRow({
  jobs,
  applicationsByJob,
  canSave,
  saving,
  saveErrors,
  eligible,
  companion,
  onSave,
  onRefreshNow,
}: {
  jobs: JobSummary[];
  applicationsByJob: Map<string, Application>;
  canSave: boolean;
  saving: ReadonlySet<string>;
  saveErrors: Record<string, string>;
  eligible: (job: JobSummary) => boolean;
  companion: ReturnType<typeof useCompanionBridge>;
  onSave: (jobId: string) => void;
  onRefreshNow: () => void;
}) {
  return (
    <>
      <div className="sticky left-0 z-10 border-t border-edge bg-panel px-3 py-2.5" />
      {jobs.map((job) => {
        const app = applicationsByJob.get(job.id);
        return (
          <div
            key={job.id}
            className="flex flex-wrap items-center justify-end gap-1.5 border-l border-t border-[var(--jobs-hairline)] px-3 py-2.5"
          >
            {app ? (
              <span className="flex h-8 items-center gap-1.5 px-2 text-[length:var(--fs-xs)] font-medium text-ink2">
                <span className="jobs-dot jobs-dot--good" aria-hidden />
                {statusLabel(app.status)}
              </span>
            ) : (
              <button
                tabIndex={0}
                type="button"
                onClick={() => onSave(job.id)}
                disabled={saving.has(job.id) || !canSave}
                aria-label={`Add ${job.title} to tracker`}
                className="jobs-btn-soft"
              >
                {saving.has(job.id) ? (
                  <Loader2Icon
                    className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                ) : (
                  <BookmarkPlusIcon className="h-3.5 w-3.5" aria-hidden />
                )}
                Save
              </button>
            )}
            {eligible(job) &&
              job.applicationChannel !== 'internal' &&
              isSafeHttpUrl(job.applyUrl) && (
                <a
                  href={job.applyUrl}
                  onClick={(event) => {
                    if (!jobEligibility(job).canApply) {
                      event.preventDefault();
                      onRefreshNow();
                      return;
                    }
                    if (
                      companionCanOpenJob(companion.state, job.applyUrl) &&
                      isPlainPrimaryClick(event)
                    ) {
                      event.preventDefault();
                      void openJobWithCompanion(
                        companion.openJob,
                        job.applyUrl,
                        jobCompanionHandoff(job, app, { tab: 'apply' }),
                      );
                    }
                  }}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Apply for ${job.title} on the employer site`}
                  className="jobs-btn-hue"
                >
                  Apply <ExternalLinkIcon className="h-3 w-3" aria-hidden />
                </a>
              )}
            {saveErrors[job.id] && (
              <p
                role="status"
                aria-live="polite"
                className="w-full text-[length:var(--fs-xs)] text-bad"
              >
                {saveErrors[job.id]}
              </p>
            )}
          </div>
        );
      })}
    </>
  );
}
