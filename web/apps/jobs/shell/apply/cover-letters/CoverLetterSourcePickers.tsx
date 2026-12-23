import { useId } from 'react';
import { SearchIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { COVER_LETTER_TONES } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { APPLY_INPUT as INPUT_CLASS, APPLY_LABEL, ApplyField } from '../applyUi';

/** Résumé, tone, tracked-job select, and tracked-job search controls for a new cover letter. */
export function CoverLetterSourcePickers({
  resumes,
  resumeId,
  onResumeChange,
  tone,
  onToneChange,
  jobId,
  jobOptions,
  onJobChange,
  jobSearch,
  onJobSearchChange,
  matchedJobsCount,
  jobSearchTotal,
  jobSearchOffset,
  jobSearchLoading,
  jobSearchLoadingMore,
  jobSearchError,
  onLoadMoreOrRetryJobs,
}: {
  resumes: ResumeSummary[];
  resumeId: string;
  onResumeChange: (id: string) => void;
  tone: string;
  onToneChange: (tone: string) => void;
  jobId: string;
  jobOptions: JobSummary[];
  onJobChange: (id: string) => void;
  jobSearch: string;
  onJobSearchChange: (value: string) => void;
  matchedJobsCount: number;
  jobSearchTotal: number;
  jobSearchOffset: number;
  jobSearchLoading: boolean;
  jobSearchLoadingMore: boolean;
  jobSearchError: boolean;
  onLoadMoreOrRetryJobs: () => void;
}) {
  const jobSelectId = useId();
  const jobSearchId = useId();

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,8.5rem)_minmax(0,1.3fr)_minmax(0,1fr)]">
      <ApplyField label="Résumé">
        <select
          value={resumeId}
          onChange={(e) => onResumeChange(e.target.value)}
          className={INPUT_CLASS}
        >
          {!resumeId ? <option value="">Select résumé…</option> : null}
          {resumes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title}
            </option>
          ))}
        </select>
      </ApplyField>
      <ApplyField label="Tone">
        <select value={tone} onChange={(e) => onToneChange(e.target.value)} className={INPUT_CLASS}>
          {COVER_LETTER_TONES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </ApplyField>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={jobSelectId} className={APPLY_LABEL}>
          Job
        </label>
        <select
          id={jobSelectId}
          value={jobId}
          onChange={(e) => onJobChange(e.target.value)}
          className={INPUT_CLASS}
        >
          <option value="">General letter (no tracked job)</option>
          {jobOptions.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title} — {j.companyName}
            </option>
          ))}
        </select>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={jobSearchId} className={APPLY_LABEL}>
          Find tracked job
        </label>
        <span className="relative block">
          <SearchIcon
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
            aria-hidden
          />
          <input
            id={jobSearchId}
            value={jobSearch}
            maxLength={120}
            onChange={(e) => onJobSearchChange(e.target.value)}
            placeholder="Any job you track"
            className={cn(INPUT_CLASS, 'pl-8')}
          />
        </span>
        {jobSearch.trim() && (
          <span className="flex flex-wrap items-center gap-x-2 text-[length:var(--fs-2xs)] text-ink3">
            <span role="status">
              {jobSearchLoading
                ? 'Searching tracked jobs…'
                : jobSearchError
                  ? 'Search failed. Try again.'
                  : jobSearchOffset < jobSearchTotal
                    ? 'More matches available.'
                    : matchedJobsCount === 0
                      ? 'No matching tracked jobs.'
                      : `${matchedJobsCount} matching ${matchedJobsCount === 1 ? 'job' : 'jobs'} in the list`}
            </span>
            {jobSearchError || jobSearchOffset < jobSearchTotal ? (
              <button
                tabIndex={jobSearchLoading || jobSearchLoadingMore ? -1 : 0}
                type="button"
                onClick={onLoadMoreOrRetryJobs}
                disabled={jobSearchLoading || jobSearchLoadingMore}
                className="rounded-sm font-semibold text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-50"
              >
                {jobSearchLoadingMore
                  ? 'Loading more…'
                  : jobSearchError
                    ? 'Retry job search'
                    : 'Load more jobs'}
              </button>
            ) : null}
          </span>
        )}
      </div>
    </div>
  );
}
