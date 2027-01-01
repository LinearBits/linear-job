import { DirectoryCard } from './library/DirectoryCard';
import { resumeLabel } from './library/resumeSummary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangleIcon, ArrowLeftIcon, RefreshCwIcon, SearchIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { ROLE_BLUEPRINTS } from './library/roleBlueprints';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { matchesSearchFields } from '@jobs/lib/search/score';
import { syncTypedQuery } from '@jobs/lib/search/typedQuery';
import { chromeText } from '@/shell/chromeUi';
import { useAuth } from '@/platform/session/authContext';
import { Button } from '@linearbits/shared/ui/formControls';
import { PaginationControls } from './PaginationControls';
import type { Resume, ResumeDirectoryEntry } from './data/resumesApi';
import { getResumeResult, listResumeDirectoryResult } from './data/resumesApi';
import { clampPage, pageCount, pageItems } from './pagination';
import {
  DIRECTORY_PAGE_SIZE,
  DIRECTORY_TRACKS,
  DirectoryPeekModal,
  DirectorySkeleton,
  type DirectorySortMode,
  type DirectoryTrack,
} from './DirectoryParts';

const QUERY_DEBOUNCE_MS = 200;

interface DirectoryPageProps {
  onSelect: (resume: Resume) => void;
  onCustomize: (resume: Resume) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onOpenStudio: () => void;
}

const SESSION_BOOTSTRAP_ERROR =
  'Couldn’t start a browsing session. Check that you’re online, then retry.';

export function DirectoryPage({
  onSelect,
  onCustomize,
  query,
  onQueryChange,
  onOpenStudio,
}: DirectoryPageProps) {
  const { ensureSignedIn } = useAuth();
  const ensureSignedInRef = useRef(ensureSignedIn);
  ensureSignedInRef.current = ensureSignedIn;
  const [entries, setEntries] = useState<ResumeDirectoryEntry[]>([]);
  const [fetching, setFetching] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [openError, setOpenError] = useState('');
  const [opening, setOpening] = useState<{ id: string; customize: boolean } | null>(null);
  const [peekingId, setPeekingId] = useState<string | null>(null);
  const [peekResume, setPeekResume] = useState<Resume | null>(null);
  const [trackFilter, setTrackFilter] = useState<DirectoryTrack>('all');
  const [sortMode, setSortMode] = useState<DirectorySortMode>('recent');
  const [inputValue, setInputValue] = useState(query);
  const [page, setPage] = useState(1);
  const fetchRequestRef = useRef(0);
  const openRequestRef = useRef(0);
  const resultsRef = useRef<HTMLDivElement>(null);
  const previousPageRef = useRef(1);
  const focusResultsOnPageChangeRef = useRef(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onQueryChangeRef = useRef(onQueryChange);
  onQueryChangeRef.current = onQueryChange;

  useEffect(() => {
    setInputValue((current) => syncTypedQuery(current, query));
  }, [query]);

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  const fetchDirectory = useCallback(async () => {
    const requestId = ++fetchRequestRef.current;
    setFetching(true);
    setLoadError('');
    try {
      // Directory requires a session cookie; mint a guest if the browser has none.
      const sessionId = await ensureSignedInRef.current();
      if (requestId !== fetchRequestRef.current) return;
      if (!sessionId) {
        setLoadError(SESSION_BOOTSTRAP_ERROR);
        return;
      }
      const res = await listResumeDirectoryResult();
      if (requestId !== fetchRequestRef.current) return;
      if (res.ok) setEntries(res.data);
      else setLoadError(res.error);
    } catch {
      if (requestId === fetchRequestRef.current) {
        setLoadError('Could not load public résumés — please try again.');
      }
    } finally {
      if (requestId === fetchRequestRef.current) setFetching(false);
    }
  }, []);

  useEffect(() => {
    void fetchDirectory();
  }, [fetchDirectory]);

  useEffect(
    () => () => {
      fetchRequestRef.current += 1;
      openRequestRef.current += 1;
    },
    [],
  );

  const filtered = useMemo(() => {
    const activeTrack = DIRECTORY_TRACKS.find((t) => t.id === trackFilter);
    const list = entries.filter((e) => {
      if (
        query.trim() &&
        !matchesSearchFields(query, e.title, e.ownerDisplayName, e.originalFilename)
      ) {
        return false;
      }
      if (activeTrack?.pattern) {
        const text = `${e.title} ${e.originalFilename}`;
        if (!activeTrack.pattern.test(text)) return false;
      }
      return true;
    });
    if (sortMode === 'title') {
      return [...list].sort((a, b) => resumeLabel(a).localeCompare(resumeLabel(b)));
    }
    return list;
  }, [entries, query, sortMode, trackFilter]);

  useEffect(() => {
    setPage((current) => clampPage(current, filtered.length, DIRECTORY_PAGE_SIZE));
  }, [filtered.length]);

  const currentPage = clampPage(page, filtered.length, DIRECTORY_PAGE_SIZE);
  const directoryPageCount = pageCount(filtered.length, DIRECTORY_PAGE_SIZE);
  const visibleEntries = useMemo(
    () => pageItems(filtered, currentPage, DIRECTORY_PAGE_SIZE),
    [currentPage, filtered],
  );

  useEffect(() => {
    if (previousPageRef.current === currentPage) return;
    previousPageRef.current = currentPage;
    if (!focusResultsOnPageChangeRef.current) return;
    focusResultsOnPageChangeRef.current = false;
    const results = resultsRef.current;
    results?.scrollTo?.({ top: 0, behavior: 'auto' });
    results?.focus({ preventScroll: true });
  }, [currentPage]);

  const handlePageChange = (nextPage: number) => {
    focusResultsOnPageChangeRef.current = true;
    setPage(nextPage);
  };

  const scheduleQueryChange = (next: string) => {
    setInputValue(next);
    setPage(1);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      onQueryChangeRef.current(next);
    }, QUERY_DEBOUNCE_MS);
  };

  const clearSearch = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setInputValue('');
    setTrackFilter('all');
    setPage(1);
    onQueryChange('');
  };

  const quickPeekResume = async (id: string) => {
    const requestId = ++openRequestRef.current;
    setPeekingId(id);
    setOpenError('');
    try {
      const sessionId = await ensureSignedInRef.current();
      if (requestId !== openRequestRef.current) return;
      if (!sessionId) {
        setOpenError(SESSION_BOOTSTRAP_ERROR);
        return;
      }
      const res = await getResumeResult(id);
      if (requestId !== openRequestRef.current) return;
      if (!res.ok) {
        setOpenError(res.error || 'Could not open this résumé — please try again.');
        return;
      }
      setPeekResume(res.data);
    } catch {
      if (requestId === openRequestRef.current) {
        setOpenError('Could not open this résumé — please try again.');
      }
    } finally {
      if (requestId === openRequestRef.current) setPeekingId(null);
    }
  };

  const openResume = async (id: string, customize: boolean) => {
    const requestId = ++openRequestRef.current;
    setOpening({ id, customize });
    setOpenError('');
    try {
      const sessionId = await ensureSignedInRef.current();
      if (requestId !== openRequestRef.current) return;
      if (!sessionId) {
        setOpenError(SESSION_BOOTSTRAP_ERROR);
        return;
      }
      const res = await getResumeResult(id);
      if (requestId !== openRequestRef.current) return;
      if (!res.ok) {
        setOpenError(res.error || 'Could not open this résumé — please try again.');
        return;
      }
      if (customize) onCustomize(res.data);
      else onSelect(res.data);
    } catch {
      if (requestId === openRequestRef.current) {
        setOpenError('Could not open this résumé — please try again.');
      }
    } finally {
      if (requestId === openRequestRef.current) setOpening(null);
    }
  };

  const resultLabel =
    query.trim() || trackFilter !== 'all'
      ? `${filtered.length} ${filtered.length === 1 ? 'match' : 'matches'}`
      : `${entries.length} public ${entries.length === 1 ? 'résumé' : 'résumés'}`;

  return (
    <div className="resume-directory-shell flex flex-1 flex-col min-h-0">
      <div className="resume-directory-discover shrink-0">
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft"
          data-icon-only
          onClick={onOpenStudio}
          aria-label="Back to Résumé Studio"
          title="Back to Résumé Studio"
        >
          <ArrowLeftIcon size={16} aria-hidden />
        </button>
        <div className="resume-directory-discover__copy">
          <h1 className="resume-directory-discover__title">Public résumés</h1>
          {!fetching && !loadError && entries.length > 0 ? (
            <span className="resume-directory-discover__meta">{resultLabel}</span>
          ) : null}
        </div>
        <div className="resume-directory-search__box relative">
          <SearchIcon className="absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3" />
          <input
            type="search"
            value={inputValue}
            onChange={(e) => scheduleQueryChange(e.target.value)}
            aria-label="Search public résumés"
            placeholder="Search by name, title, or file…"
            className={cn(
              'w-full rounded-lg border border-edge bg-panel py-1 ps-8 pe-3 text-ink outline-none',
              'placeholder:text-ink3 focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:ring-2 focus:ring-[var(--jh-glow)]',
              chromeText.sm,
            )}
          />
        </div>
      </div>

      {!fetching && !loadError && entries.length > 0 ? (
        <div className="resume-directory-filters">
          <div
            className="flex min-w-0 items-center gap-1 overflow-x-auto py-1"
            role="group"
            aria-label="Filter public résumés by engineering track"
          >
            {DIRECTORY_TRACKS.map((track) => (
              <button
                tabIndex={0}
                key={track.id}
                type="button"
                aria-pressed={trackFilter === track.id}
                onClick={() => {
                  setTrackFilter(track.id);
                  setPage(1);
                }}
                className="resume-focus-chip"
              >
                {track.label}
              </button>
            ))}
          </div>
          <JobsSegmented
            label="Sort public résumés"
            size="sm"
            value={sortMode}
            onChange={(next) => {
              setPage(1);
              setSortMode(next);
            }}
            options={[
              { id: 'recent', label: 'Recent' },
              { id: 'title', label: 'A–Z' },
            ]}
          />
        </div>
      ) : null}

      {openError && (
        <div
          className="mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-bad/30 bg-panel px-3 py-1.5 text-bad sm:mx-4"
          role="alert"
        >
          <AlertTriangleIcon className="h-4 w-4 shrink-0" />
          <p className={cn('flex-1', chromeText.sm)}>{openError}</p>
          <button
            tabIndex={0}
            type="button"
            onClick={() => setOpenError('')}
            className="text-xs font-medium underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        ref={resultsRef}
        tabIndex={-1}
        aria-label={
          fetching
            ? 'Public résumés loading'
            : `Public résumés, page ${currentPage} of ${Math.max(directoryPageCount, 1)}`
        }
        className="resume-directory-grid-wrap flex-1 overflow-y-auto px-3 pb-3 pt-2 outline-none sm:px-4"
      >
        {fetching ? (
          <>
            <p className="sr-only" role="status">
              Loading public résumés…
            </p>
            <DirectorySkeleton />
          </>
        ) : loadError ? (
          <div role="alert">
            <JobsEmptyState
              art="search"
              title="Couldn’t load the directory"
              hint={loadError}
              actions={
                <Button size="sm" onClick={() => void fetchDirectory()}>
                  <RefreshCwIcon className="h-3.5 w-3.5" aria-hidden />
                  Retry
                </Button>
              }
            />
          </div>
        ) : entries.length === 0 ? (
          <div className="resume-directory-empty">
            <div aria-hidden className="resume-directory-empty__art">
              {ROLE_BLUEPRINTS.flatMap((role) =>
                role.art ? [<img key={role.id} src={role.art} alt="" />] : [],
              )}
            </div>
            <h3>No public résumés yet</h3>
            <p>
              Résumés appear here when their owners make them public. Yours stay private until you
              choose to share them.
            </p>
            <Button variant="primary" size="sm" onClick={onOpenStudio}>
              Open Résumé Studio
            </Button>
          </div>
        ) : (
          <>
            <p className="sr-only" role="status" aria-live="polite">
              Showing public résumés page {currentPage} of {directoryPageCount}.
            </p>
            {filtered.length === 0 ? (
              <JobsEmptyState
                art="search"
                title="No matches"
                hint={
                  query.trim() ? `No résumés match “${query}”.` : 'Try another engineering track.'
                }
                actions={
                  <span className="flex flex-wrap justify-center gap-2">
                    <Button size="sm" onClick={clearSearch}>
                      Clear search
                    </Button>
                    <Button variant="primary" size="sm" onClick={onOpenStudio}>
                      Open Résumé Studio
                    </Button>
                  </span>
                }
              />
            ) : (
              <>
                <div className="resume-directory-grid resume-directory-grid--enter grid items-stretch gap-3 @min-[36rem]/resume-hub:grid-cols-2 @min-[54rem]/resume-hub:grid-cols-3 @min-[72rem]/resume-hub:grid-cols-4 @min-[92rem]/resume-hub:grid-cols-5">
                  {visibleEntries.map((e) => (
                    <DirectoryCard
                      key={e.id}
                      entry={e}
                      opening={opening}
                      peeking={peekingId === e.id}
                      onView={() => void openResume(e.id, false)}
                      onCustomize={() => void openResume(e.id, true)}
                      onPeek={() => void quickPeekResume(e.id)}
                    />
                  ))}
                </div>
                <PaginationControls
                  page={currentPage}
                  pageCount={directoryPageCount}
                  itemCount={filtered.length}
                  label="public résumés"
                  onPageChange={handlePageChange}
                />
              </>
            )}
          </>
        )}
      </div>

      {peekResume ? (
        <DirectoryPeekModal
          resume={peekResume}
          onClose={() => setPeekResume(null)}
          onView={(chosen) => {
            setPeekResume(null);
            onSelect(chosen);
          }}
          onCustomize={(chosen) => {
            setPeekResume(null);
            onCustomize(chosen);
          }}
        />
      ) : null}
    </div>
  );
}
