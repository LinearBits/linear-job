import { Link } from 'react-router-dom';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { stageOf, statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { applicationSources } from './applicationSource';
import { trackerCardPath } from './applicationText';
import type { TrackedJob } from './manualApplicationsApi';

/** "Already in your pipeline: Applied, from LinkedIn." */
export function alreadyTrackedText(application: Application): string {
  const sites = applicationSources(application).map(({ site }) => site);
  const from = sites.length > 0 ? `, from ${sites.join(' and ')}` : '';
  return `Already in your pipeline: ${statusLabel(application.status)}${from}.`;
}

/** Shown instead of a second copy when a job typed in by hand is already saved. */
export function AlreadyTracked({
  tracked,
  busy = false,
  onOpen,
  onAddSeparately,
}: {
  tracked: TrackedJob;
  busy?: boolean;
  /** Closes a dialog this sits in, so the opened job is not left behind it. */
  onOpen?: () => void;
  onAddSeparately: () => void;
}) {
  const { application, canAddSeparately } = tracked;
  return (
    <div
      role="alert"
      data-hue={stageOf(application.status).hue}
      className="grid gap-1.5 rounded-lg border border-[var(--jh-line)] bg-[var(--jh-soft)] px-3 py-2.5 text-xs text-ink"
    >
      <p className="font-medium">{alreadyTrackedText(application)}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link to={trackerCardPath(application.id)} onClick={onOpen} className="jobs-card__link">
          Open it
        </Link>
        {canAddSeparately ? (
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            disabled={busy}
            onClick={onAddSeparately}
            className="jobs-card__link"
          >
            It’s a different opening, add it
          </button>
        ) : null}
      </div>
    </div>
  );
}
