/**
 * Which boards carry the same posting. Reads data the dialog already loaded
 * and renders nothing when the posting is only on a single board.
 */

import { ExternalLinkIcon, ShieldCheckIcon } from 'lucide-react';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import type { JobSourceSighting } from '@jobs/shell/jobs/data/featuresApi';
import { sourceLabel } from '@jobs/shell/hub/shared/hubUi';

const SECTION_TITLE = 'text-sm font-semibold tracking-[-0.01em] text-ink';

interface Board {
  key: string;
  name: string;
  url: string | null;
  direct: boolean;
  closed: boolean;
}

/**
 * Every board carrying this posting, once each. The same board can list a
 * role several times (reposts under new ids); those count as one board.
 */
function postingBoards(
  job: Pick<JobDetail, 'sources'>,
  sightings: readonly JobSourceSighting[] = [],
): Board[] {
  const byKey = new Map<string, Board>();
  const add = (board: Board) => {
    const existing = byKey.get(board.key);
    if (!existing) {
      byKey.set(board.key, board);
      return;
    }
    // Keep the most useful listing: a live, linkable, direct one.
    if (
      (existing.closed && !board.closed) ||
      (!existing.url && board.url) ||
      (!existing.direct && board.direct)
    ) {
      byKey.set(board.key, { ...board, direct: existing.direct || board.direct });
    }
  };
  for (const src of job.sources ?? []) {
    const name = src.sourceName || sourceLabel(src.source);
    add({
      key: name.trim().toLowerCase(),
      name,
      url: isSafeHttpUrl(src.applyUrl) ? src.applyUrl : null,
      direct: Boolean(src.isDirectAts ?? (src as unknown as { isDirectATS?: boolean }).isDirectATS),
      closed: false,
    });
  }
  for (const s of sightings) {
    const name = sourceLabel(s.source);
    add({
      key: name.trim().toLowerCase(),
      name,
      url: isSafeHttpUrl(s.applyUrl) ? s.applyUrl : null,
      direct: false,
      closed: s.jobStatus !== 'active',
    });
  }
  return Array.from(byKey.values()).sort((a, b) => Number(b.direct) - Number(a.direct));
}

/** "Found on 3 boards": each board once, the employer's own ATS first. */
export function PostingBoards({
  job,
  sightings = [],
  className,
}: {
  job: JobDetail;
  /** Merged source sightings, when loaded; folded into the same list. */
  sightings?: readonly JobSourceSighting[];
  className?: string;
}) {
  const boards = postingBoards(job, sightings);
  // One board is just where the posting already says it came from.
  if (boards.length < 2) return null;
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={SECTION_TITLE}>Boards</h3>
        <span className="text-[length:var(--fs-2xs)] font-medium text-ink3">
          Found on {boards.length} boards
        </span>
      </div>
      <ul className="mt-1.5 grid">
        {boards.map((board) => (
          <li
            key={board.key}
            className="flex min-w-0 items-center gap-2 py-1 text-[length:var(--fs-xs)]"
          >
            <span className="min-w-0 flex-1 truncate font-medium text-ink">{board.name}</span>
            {board.direct ? (
              <span
                className="inline-flex shrink-0 items-center gap-0.5 rounded bg-good/15 px-1.5 py-0.5 text-[length:var(--fs-2xs)] font-medium text-good"
                title="The employer's own applicant tracking system"
              >
                <ShieldCheckIcon className="size-3" aria-hidden />
                Direct ATS
              </span>
            ) : board.closed ? (
              <span className="shrink-0 text-[length:var(--fs-2xs)] text-ink3">Closed</span>
            ) : null}
            {board.url ? (
              <a
                href={board.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`View on ${board.name}`}
                className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
              >
                <ExternalLinkIcon className="size-3" aria-hidden />
              </a>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
