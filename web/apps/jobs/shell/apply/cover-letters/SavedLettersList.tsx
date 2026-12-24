import { useId } from 'react';
import { FileTextIcon, FilesIcon, Loader2Icon, PenLineIcon, SearchIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { CoverLetter } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { APPLY_BTN_SOFT, APPLY_INPUT as INPUT_CLASS, ApplyErrorNotice } from '../applyUi';
import { letterMeta, letterTitle } from './coverLetterHelpers';

/** Sidebar card listing saved cover letters with search and load-more pagination. */
export function SavedLettersList({
  letters,
  savedSearch,
  onSavedSearchChange,
  resultsCurrent,
  hasMoreLetters,
  searching,
  loadingMore,
  listError,
  openLetterId,
  onRefresh,
  onLoadMore,
  onSelectLetter,
  onWriteLetter,
}: {
  letters: CoverLetter[];
  savedSearch: string;
  onSavedSearchChange: (value: string) => void;
  resultsCurrent: boolean;
  hasMoreLetters: boolean;
  searching: boolean;
  loadingMore: boolean;
  listError: string | null;
  openLetterId: string | null;
  onRefresh: () => void;
  onLoadMore: () => void;
  onSelectLetter: (id: string) => void;
  onWriteLetter: () => void;
}) {
  const savedHeadingId = useId();

  return (
    <section
      aria-labelledby={savedHeadingId}
      className="jobs-card flex min-w-0 flex-col overflow-hidden p-0 lg:sticky lg:top-3 lg:max-h-[calc(100dvh-12rem)]"
    >
      <header className="flex min-h-11 flex-col gap-2 border-b border-[var(--jobs-hairline)] px-3 py-2.5">
        <div className="flex items-center gap-2">
          <FilesIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
          <h2
            id={savedHeadingId}
            className="text-[length:var(--fs-xs)] font-semibold text-ink"
            title="Saved letters are reused by the application kit builder."
          >
            Saved letters
          </h2>
          <span className="text-[12px] tabular-nums text-ink3" aria-live="polite">
            {resultsCurrent
              ? `${letters.length}${hasMoreLetters ? '+' : ''}`
              : searching
                ? 'Searching…'
                : ''}
          </span>
        </div>
        {letters.length > 0 || savedSearch ? (
          <label className="relative block min-w-0">
            <SearchIcon
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
              aria-hidden
            />
            <input
              type="search"
              aria-label="Search saved cover letters"
              className={cn(INPUT_CLASS, 'h-8 pl-8')}
              placeholder="Find a letter"
              value={savedSearch}
              maxLength={120}
              onChange={(event) => onSavedSearchChange(event.target.value)}
            />
          </label>
        ) : null}
      </header>
      {listError && (
        <div className="p-3">
          <ApplyErrorNotice
            title="Could not load cover letters"
            description={listError}
            onRetry={onRefresh}
          />
        </div>
      )}
      {!resultsCurrent ? null : letters.length === 0 && !savedSearch && !listError ? (
        <div className="flex flex-col gap-1 px-3 py-4">
          <p className="text-[length:var(--fs-xs)] font-medium text-ink">No saved letters yet</p>
          <p className="text-[12px] leading-relaxed text-ink3">
            Save a draft to keep it here and use it in your application kits.
          </p>
          <button
            tabIndex={0}
            type="button"
            className={cn(APPLY_BTN_SOFT, 'mt-1.5 self-start')}
            onClick={onWriteLetter}
          >
            <PenLineIcon className="size-3.5" aria-hidden />
            Write a letter
          </button>
        </div>
      ) : letters.length === 0 ? (
        !listError ? (
          <p className="px-3 py-4 text-center text-[12px] text-ink3">
            No saved letters match your search.{' '}
            <button
              tabIndex={0}
              type="button"
              className="font-medium text-ink2 underline hover:text-ink"
              onClick={() => onSavedSearchChange('')}
            >
              Clear search
            </button>
          </p>
        ) : null
      ) : (
        <ul
          aria-label="Saved letters"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
        >
          {letters.map((letter) => (
            <li key={letter.id}>
              <button
                tabIndex={0}
                type="button"
                onClick={() => onSelectLetter(letter.id)}
                aria-haspopup="dialog"
                aria-current={openLetterId === letter.id ? 'true' : undefined}
                className={cn(
                  'flex w-full min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                  openLetterId === letter.id
                    ? 'bg-[var(--jobs-muted-fill)]'
                    : 'hover:bg-[var(--jobs-muted-fill)]',
                )}
              >
                <FileTextIcon className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[length:var(--fs-xs)] font-medium text-ink">
                    {letterTitle(letter)}
                  </span>
                  <span className="block truncate text-[12px] text-ink3">{letterMeta(letter)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {resultsCurrent && hasMoreLetters ? (
        <div className="border-t border-[var(--jobs-hairline)] p-2">
          <button
            tabIndex={loadingMore || searching ? -1 : 0}
            type="button"
            className={cn(APPLY_BTN_SOFT, 'w-full justify-center')}
            disabled={loadingMore || searching}
            onClick={onLoadMore}
          >
            {loadingMore ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
            Load more letters
          </button>
        </div>
      ) : null}
    </section>
  );
}
