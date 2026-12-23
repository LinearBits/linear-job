import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookmarkIcon, BookmarkXIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { searchJobPath } from '@jobs/jobsPaths';
import { deleteJobBookmark, type JobBookmarkItem } from '@jobs/shell/jobs/data/featuresApi';
import { MenuLabel } from '../shared/JobsCondense';
import { FilterDropdown } from './FilterDropdown';
import { forgetBookmark, retryBookmarks, useSavedJobState } from './savedJobState';

const ROW =
  'flex min-h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[length:var(--fs-xs)] font-medium text-ink2 transition hover:bg-[var(--jh-soft)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)]';
const REMOVE =
  'grid size-8 shrink-0 place-items-center rounded-lg text-ink3 transition hover:bg-[var(--jh-soft)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)] disabled:opacity-50';

function hint(b: JobBookmarkItem): string {
  const where = b.remote ? 'Remote' : b.location;
  const closed = b.jobStatus && b.jobStatus !== 'active' ? 'Closed' : '';
  return [b.companyName, where, closed].filter(Boolean).join(' · ');
}

/** The open dropdown's list; mounting it loads the shortlist (once per session). */
function ShortlistPanel({ close, onOpen }: { close: () => void; onOpen: (jobId: string) => void }) {
  const runtime = useAppRuntime();
  const saved = useSavedJobState(true);
  const bookmarks = saved.bookmarks ?? [];
  const [collectionFilter, setCollectionFilter] = useState('All');
  const collections = Array.from(
    new Set(bookmarks.map((b) => (b.collection || 'Shortlist').trim() || 'Shortlist')),
  );
  const visibleBookmarks =
    collectionFilter === 'All'
      ? bookmarks
      : bookmarks.filter(
          (b) => ((b.collection || 'Shortlist').trim() || 'Shortlist') === collectionFilter,
        );
  const [busy, setBusy] = useState<string | null>(null);

  const remove = async (b: JobBookmarkItem) => {
    if (busy) return;
    setBusy(b.jobId);
    const res = await deleteJobBookmark(b.jobId);
    setBusy(null);
    if (res.ok || res.status === 404) forgetBookmark(runtime, { id: b.jobId });
  };

  return (
    <div className="flex flex-col gap-px p-1.5">
      <MenuLabel>Shortlisted</MenuLabel>
      {bookmarks.length > 0 && collections.length > 1 ? (
        <div
          role="group"
          aria-label="Filter shortlist by collection"
          className="mb-1.5 flex flex-wrap gap-1 px-1"
        >
          {['All', ...collections].map((col) => (
            <button
              tabIndex={0}
              key={col}
              type="button"
              aria-pressed={collectionFilter === col}
              onClick={() => setCollectionFilter(col)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                collectionFilter === col
                  ? 'bg-[var(--jobs-muted-fill)] text-ink'
                  : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink'
              }`}
            >
              {col}
            </button>
          ))}
        </div>
      ) : null}
      {saved.bookmarks === null && saved.bookmarksFailed ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-2 pb-1.5 pt-0.5 text-[length:var(--fs-xs)] text-bad"
        >
          <span>Couldn’t load your shortlist.</span>
          <button
            tabIndex={0}
            type="button"
            data-option
            onClick={() => retryBookmarks(runtime)}
            className="rounded-md px-2 py-1 font-semibold text-ink hover:bg-[var(--jh-soft)]"
          >
            Retry
          </button>
        </div>
      ) : saved.bookmarks === null ? (
        <p
          role="status"
          className="px-2 pb-1.5 pt-0.5 text-[length:var(--fs-xs)] leading-5 text-ink3"
        >
          Loading…
        </p>
      ) : bookmarks.length === 0 ? (
        <p className="px-2 pb-1.5 pt-0.5 text-[length:var(--fs-xs)] leading-5 text-ink3">
          Pick “Shortlist” in a role’s detail to keep it here.
        </p>
      ) : (
        <ul
          aria-label="Shortlisted roles"
          className="flex max-h-80 flex-col gap-px overflow-y-auto"
        >
          {visibleBookmarks.map((b) => {
            const title = b.title || 'Untitled role';
            const line = hint(b);
            return (
              <li key={b.id || b.jobId} className="flex items-center gap-1">
                <Link
                  data-option
                  to={searchJobPath(b.jobId)}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                      return;
                    }
                    event.preventDefault();
                    close();
                    requestAnimationFrame(() => onOpen(b.jobId));
                  }}
                  className={ROW}
                >
                  <span aria-hidden className="grid size-6 shrink-0 place-items-center text-ink3">
                    <BookmarkIcon className="size-3.5" />
                  </span>
                  <span
                    className="flex min-w-0 flex-col"
                    title={line ? `${title} — ${line}` : title}
                  >
                    <span className="truncate font-medium text-ink">{title}</span>
                    {line ? (
                      <span className="truncate text-[length:var(--fs-2xs)] font-normal text-ink3">
                        {line}
                      </span>
                    ) : null}
                  </span>
                </Link>
                <button
                  tabIndex={busy === b.jobId ? -1 : 0}
                  type="button"
                  data-option
                  disabled={busy === b.jobId}
                  aria-label={`Remove ${title} from shortlist`}
                  title="Remove from shortlist"
                  onClick={() => void remove(b)}
                  className={REMOVE}
                >
                  <BookmarkXIcon className="size-3.5" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Find jobs' "Shortlist" dropdown, beside Recent: every role the seeker
 * shortlisted from a role's detail. A row opens that role's dialog in place
 * (its link still opens in a new tab); the trailing button unshortlists it.
 * The list loads when first opened; the count shows once it is cached.
 */
export function ShortlistMenu({ onOpen }: { onOpen: (jobId: string) => void }) {
  const count = useSavedJobState(false).bookmarks?.length ?? 0;
  return (
    <span className="inline-flex shrink-0">
      <FilterDropdown
        label="Shortlist"
        icon={BookmarkIcon}
        align="end"
        width={320}
        ariaLabel={count > 0 ? `Shortlisted roles (${count})` : 'Shortlisted roles'}
        className="[&_.jobs-filter-pill]:h-9 [&_.jobs-filter-pill>span]:sr-only xl:[&_.jobs-filter-pill>span]:not-sr-only"
      >
        {(close) => <ShortlistPanel close={close} onOpen={onOpen} />}
      </FilterDropdown>
    </span>
  );
}
