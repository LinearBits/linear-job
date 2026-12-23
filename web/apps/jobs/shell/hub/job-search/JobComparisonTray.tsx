import { BookmarkPlusIcon, GitCompareArrowsIcon, Loader2Icon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import '../shared/jobSearch.css';
import { JOB_COMPARE_LIMIT } from './useJobComparison';

export function JobComparisonTray({
  bulkError,
  bulkSaving,
  canSave,
  guestSave,
  jobs,
  unsavedSelectedCount,
  onBulkSave,
  onClear,
  onCompare,
  onRemove,
}: {
  bulkError: string | null;
  bulkSaving: boolean;
  canSave: boolean;
  guestSave: boolean;
  jobs: readonly { id: string; title: string; companyName: string }[];
  unsavedSelectedCount: number;
  onBulkSave: () => void;
  onClear: () => void;
  onCompare: () => void;
  onRemove: (id: string) => void;
}) {
  const selectedCount = jobs.length;
  if (selectedCount === 0) return null;

  return (
    <div
      role="region"
      aria-label="Roles to compare"
      className={cn(
        'pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4',
        guestSave ? 'bottom-24' : 'bottom-4',
      )}
    >
      <div className="jobs-dialog pointer-events-auto flex max-h-[60dvh] w-full max-w-2xl flex-wrap items-center gap-3 overflow-y-auto overscroll-contain px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <GitCompareArrowsIcon className="size-4 shrink-0 text-ink3" aria-hidden />
          <div className="min-w-0">
            <p className="text-[length:var(--fs-xs)] font-semibold leading-4 text-ink">
              {selectedCount} selected
              {selectedCount < 2 ? (
                <span className="ml-1.5 font-normal text-ink3">· pick 1 more to compare</span>
              ) : null}
            </p>
            <div className="mt-1 flex items-center gap-1" aria-hidden>
              {Array.from({ length: JOB_COMPARE_LIMIT }, (_, index) => (
                <span
                  key={index}
                  className={cn(
                    'h-1 w-4 rounded-full',
                    index < selectedCount ? 'bg-ink' : 'bg-panel2',
                  )}
                />
              ))}
              <span className="ml-1 text-[length:var(--fs-2xs)] leading-none text-ink3">
                (max {JOB_COMPARE_LIMIT})
              </span>
            </div>
          </div>
        </div>
        <div className="ms-auto flex flex-wrap items-center justify-end gap-1.5">
          <button
            tabIndex={0}
            type="button"
            onClick={onClear}
            className="flex h-8 items-center gap-1 rounded-md px-2 text-[length:var(--fs-xs)] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <XIcon className="h-3.5 w-3.5" aria-hidden />
            Clear
          </button>
          {unsavedSelectedCount > 0 && canSave && (
            <button
              tabIndex={bulkSaving ? -1 : 0}
              type="button"
              onClick={onBulkSave}
              disabled={bulkSaving}
              className="jobs-btn-soft"
            >
              {bulkSaving ? (
                <Loader2Icon
                  className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden
                />
              ) : (
                <BookmarkPlusIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              Add {unsavedSelectedCount} to tracker
            </button>
          )}
          <button
            tabIndex={0}
            type="button"
            onClick={onCompare}
            disabled={selectedCount < 2}
            title={selectedCount < 2 ? 'Select at least 2 jobs' : 'Compare selected jobs'}
            className="jobs-btn-hue"
          >
            <GitCompareArrowsIcon className="h-3.5 w-3.5" aria-hidden />
            Compare
          </button>
        </div>
        <ul aria-label="Selected roles" className="flex w-full flex-wrap gap-1.5">
          {jobs.map((job) => (
            <li key={job.id} className="min-w-0 max-w-full">
              <button
                tabIndex={0}
                type="button"
                onClick={(event) => {
                  const siblings = event.currentTarget.closest('li');
                  const next = siblings?.nextElementSibling ?? siblings?.previousElementSibling;
                  next?.querySelector('button')?.focus();
                  onRemove(job.id);
                }}
                className="flex min-h-9 min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-edge px-2 py-1 text-start text-[length:var(--fs-xs)] text-ink2 hover:bg-panel2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                aria-label={`Remove ${job.title} at ${job.companyName} from selection`}
              >
                <span className="min-w-0 wrap-anywhere">
                  <span className="font-medium text-ink">{job.title}</span>
                  {' · '}
                  {job.companyName}
                </span>
                <XIcon className="size-3.5 shrink-0" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {bulkError && (
          <p className="w-full text-[length:var(--fs-xs)] text-bad" role="alert">
            {bulkError}
          </p>
        )}
      </div>
    </div>
  );
}
