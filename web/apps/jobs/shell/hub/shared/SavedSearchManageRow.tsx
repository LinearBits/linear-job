import { useId, useRef, type MouseEvent } from 'react';
import {
  BellIcon,
  BellOffIcon,
  ExternalLinkIcon,
  EyeIcon,
  Loader2Icon,
  RssIcon,
  Trash2Icon,
} from 'lucide-react';
import { Chip } from '@linearbits/design/components';
import { buildJobSearchQuery, type SavedSearchCadence } from '@jobs/shell/jobs/data/jobsApi';
import type { SavedSearchFeedConfig } from '@jobs/shell/jobs/data/featuresApi';
import { jobsHref, searchJobPath, searchPath } from '@jobs/jobsPaths';
import {
  CADENCE_OPTIONS,
  cadenceLabel,
  describeSavedFilter,
  lastFiredLabel,
  type PreviewState,
  type SavedSearchWithFeed,
} from './savedSearchesHelpers';

function SavedSearchPreviewList({ state, onRetry }: { state: PreviewState; onRetry: () => void }) {
  if (state.status === 'loading') {
    return (
      <p className="flex items-center gap-1.5 text-ink3" role="status">
        <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        Finding matches…
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-bad" role="alert">
          {state.error}
        </p>
        <button tabIndex={0} type="button" onClick={onRetry} className="jobs-btn-soft min-h-9">
          Retry preview
        </button>
      </div>
    );
  }
  if (state.jobs.length === 0) {
    return <p className="text-ink3">No open roles match this search right now.</p>;
  }
  return (
    <>
      <p className="mb-1 text-ink3">
        {state.total > state.jobs.length
          ? `Showing ${state.jobs.length} of ${state.total} matching roles`
          : `${state.jobs.length} matching role${state.jobs.length === 1 ? '' : 's'}`}
      </p>
      <ul className="flex flex-col gap-0.5">
        {state.jobs.map((job) => (
          <li key={job.id} className="min-w-0 wrap-anywhere">
            <a
              href={jobsHref(searchJobPath(job.id))}
              className="font-medium text-ink hover:underline"
            >
              {job.title}
            </a>
            {job.companyName ? <span className="text-ink3"> · {job.companyName}</span> : null}
          </li>
        ))}
      </ul>
    </>
  );
}

interface SavedSearchManageRowProps {
  search: SavedSearchWithFeed;
  signedIn: boolean;
  showPriorityAlerts: boolean;
  knownFeedConfig?: SavedSearchFeedConfig | undefined;
  saving: boolean;
  previewOpen: boolean;
  preview: PreviewState | null;
  onViewResults: (event: MouseEvent<HTMLAnchorElement>) => void;
  onSavePriorityAlert: (enabled: boolean) => void;
  onChangeCadence: (next: SavedSearchCadence) => void;
  onTogglePreview: () => void;
  onRetryPreview: () => void;
  onToggleFeedSettings: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
}

/** Row displaying a saved search with cadence, preview, feed, and delete actions. */
export function SavedSearchManageRow({
  search,
  signedIn,
  showPriorityAlerts,
  knownFeedConfig,
  saving,
  previewOpen,
  preview,
  onViewResults,
  onSavePriorityAlert,
  onChangeCadence,
  onTogglePreview,
  onRetryPreview,
  onToggleFeedSettings,
  onToggleActive,
  onDelete,
}: SavedSearchManageRowProps) {
  const previewId = useId();
  const previewTrigger = useRef<HTMLButtonElement>(null);
  return (
    <li
      aria-busy={saving}
      className="flex flex-col gap-1.5 rounded-lg border border-edge bg-panel px-2.5 py-2 transition-colors hover:border-edge2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="wrap-anywhere text-[length:var(--fs-xs)] font-semibold text-ink">
            {search.name}
          </span>
          {!search.active ? (
            <span role="status" className="jobs-pill text-ink3">
              Alerts paused
            </span>
          ) : null}
          {search.hitCount > 0 && (
            <span className="jobs-pill h-5 px-1.5">{search.hitCount} alerted</span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {describeSavedFilter(search.filter)
            .slice(0, 5)
            .map((chip, i) => (
              <Chip key={`${search.id}-${chip}-${i}`}>{chip}</Chip>
            ))}
        </div>
        <div className="mt-1 text-[length:var(--fs-xs)] text-ink3">
          {cadenceLabel(search.cadence)}
          {search.matchFloor > 0 && ` · ${search.matchFloor}%+`}
          {' · '}
          {lastFiredLabel(search.lastAlertAt)}
          {search.channels.includes('email') && ' · Email'}
        </div>
        {showPriorityAlerts &&
        search.cadence === 'instant' &&
        search.channels.length === 1 &&
        search.channels[0] === 'inbox' &&
        !(knownFeedConfig ?? search).webhookUrl?.trim() ? (
          <label className="mt-1 inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
            <input
              type="checkbox"
              aria-label={`Priority in-app alerts for ${search.name}`}
              checked={search.priorityAlerts === true}
              disabled={saving}
              onChange={(event) => onSavePriorityAlert(event.target.checked)}
            />
            Priority in-app alerts
          </label>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <a
          href={jobsHref(searchPath(buildJobSearchQuery(search.filter)))}
          onClick={onViewResults}
          className="grid size-7 place-items-center rounded-lg text-ink2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] hover:bg-panel2 hover:text-ink"
          aria-label={`View results for ${search.name}`}
          title="View results"
        >
          <ExternalLinkIcon className="size-3.5" aria-hidden />
        </a>
        <select
          value={search.cadence}
          disabled={saving}
          onChange={(event) => onChangeCadence(event.target.value as SavedSearchCadence)}
          className="rounded-lg border border-edge bg-panel px-1.5 py-1 text-[length:var(--fs-xs)] text-ink"
          aria-label={`Cadence for ${search.name}`}
        >
          {CADENCE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {signedIn && (
          <button
            tabIndex={0}
            ref={previewTrigger}
            type="button"
            onClick={onTogglePreview}
            aria-expanded={previewOpen}
            aria-controls={previewOpen ? previewId : undefined}
            className="grid size-7 place-items-center rounded-lg text-ink2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] hover:bg-panel2"
            aria-label={`Preview matches for ${search.name}`}
            title="Preview matches"
          >
            <EyeIcon className="size-3.5" aria-hidden />
          </button>
        )}
        {signedIn && (
          <button
            tabIndex={0}
            type="button"
            onClick={onToggleFeedSettings}
            className="grid size-7 place-items-center rounded-lg text-ink2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] hover:bg-panel2"
            aria-label={`RSS and webhook settings for ${search.name}`}
            title="RSS / JSON feed & webhook"
          >
            <RssIcon className="size-3.5" aria-hidden />
          </button>
        )}
        <button
          tabIndex={saving ? -1 : 0}
          type="button"
          onClick={onToggleActive}
          disabled={saving}
          className="grid size-7 place-items-center rounded-lg text-ink2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] hover:bg-panel2"
          aria-label={search.active ? `Pause ${search.name}` : `Resume ${search.name}`}
          title={search.active ? 'Pause alerts' : 'Resume alerts'}
        >
          {search.active ? (
            <BellIcon className="size-3.5" aria-hidden />
          ) : (
            <BellOffIcon className="size-3.5" aria-hidden />
          )}
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={onDelete}
          className="grid size-7 place-items-center rounded-lg text-ink2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] hover:bg-bad/10 hover:text-bad"
          aria-label={`Delete ${search.name}`}
          title="Delete saved search"
        >
          <Trash2Icon className="size-3.5" aria-hidden />
        </button>
      </div>
      {signedIn && previewOpen && preview ? (
        <div
          id={previewId}
          role="region"
          aria-label={`Matches for ${search.name}`}
          className="w-full basis-full border-t border-[var(--jobs-hairline)] pt-1.5 text-[length:var(--fs-xs)]"
        >
          <SavedSearchPreviewList
            state={preview}
            onRetry={() => {
              previewTrigger.current?.focus();
              onRetryPreview();
            }}
          />
        </div>
      ) : null}
    </li>
  );
}
