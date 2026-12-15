import { isPlaceholderSource, resumeLabel } from './library/resumeSummary';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Eye, Loader2, RefreshCw, Search, Sparkles, Users, X } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { matchesSearchFields } from '@jobs/lib/search/score';
import { syncTypedQuery } from '@jobs/lib/search/typedQuery';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import { chromeText } from '@/shell/chromeUi';
import { Avatar } from '@jobs/shell/components/Avatar';
import { useAuth } from '@/platform/session/authContext';
import { Button } from '@linearbits/shared/ui/formControls';
import { PaginationControls } from './PaginationControls';
import type { Resume, ResumeDirectoryEntry } from './data/resumesApi';
import { getResumeResult, listResumeDirectoryResult } from './data/resumesApi';
import { clampPage, pageCount, pageItems } from './pagination';

const DIRECTORY_PAGE_SIZE = 12;
const QUERY_DEBOUNCE_MS = 200;

type DirectoryTrack = 'all' | 'backend' | 'frontend' | 'fullstack' | 'data_ml' | 'infra' | 'lead';
type DirectorySortMode = 'recent' | 'title';

const DIRECTORY_TRACKS: readonly { id: DirectoryTrack; label: string; pattern: RegExp | null }[] = [
  { id: 'all', label: 'All tracks', pattern: null },
  {
    id: 'backend',
    label: 'Backend',
    pattern:
      /\b(backend|back-end|java|golang|\bgo\b|python|rust|api|distributed|systems|server)\b/i,
  },
  {
    id: 'frontend',
    label: 'Frontend',
    pattern: /\b(frontend|front-end|react|typescript|ui|ux|web|angular|vue)\b/i,
  },
  {
    id: 'fullstack',
    label: 'Full-Stack',
    pattern: /\b(full[\s-]*stack|software engineer|sde|product engineer)\b/i,
  },
  {
    id: 'data_ml',
    label: 'Data & ML',
    pattern: /\b(data|machine learning|\bml\b|\bai\b|analytics|scientist|llm|nlp)\b/i,
  },
  {
    id: 'infra',
    label: 'Infra & DevOps',
    pattern: /\b(devops|sre|platform|cloud|kubernetes|infra|security|reliability)\b/i,
  },
  {
    id: 'lead',
    label: 'Staff & Lead',
    pattern: /\b(staff|principal|lead|manager|director|architect|head of|vp)\b/i,
  },
];

interface DirectoryPageProps {
  onSelect: (resume: Resume) => void;
  onCustomize: (resume: Resume) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onOpenStudio: () => void;
}

const SESSION_BOOTSTRAP_ERROR =
  'Couldn’t start a browsing session. Check that you’re online, then retry.';

function DirectorySkeleton() {
  return (
    <div
      className="resume-directory-grid resume-directory-grid--enter grid items-stretch gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      aria-hidden
    >
      {Array.from({ length: DIRECTORY_PAGE_SIZE }, (_, index) => (
        <div key={index} className="resume-directory-card resume-directory-card--skeleton">
          <div className="flex items-center gap-2.5">
            <div className="resume-directory-skeleton resume-directory-skeleton--avatar" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="resume-directory-skeleton resume-directory-skeleton--title" />
              <div className="resume-directory-skeleton resume-directory-skeleton--meta" />
            </div>
          </div>
          <div className="resume-directory-skeleton resume-directory-skeleton--line" />
          <div className="flex gap-2 mt-auto">
            <div className="resume-directory-skeleton resume-directory-skeleton--btn flex-1" />
            <div className="resume-directory-skeleton resume-directory-skeleton--btn flex-1" />
          </div>
        </div>
      ))}
    </div>
  );
}

function DirectoryCard({
  entry,
  opening,
  peeking,
  onView,
  onCustomize,
  onPeek,
}: {
  entry: ResumeDirectoryEntry;
  opening: { id: string; customize: boolean } | null;
  peeking: boolean;
  onView: () => void;
  onCustomize: () => void;
  onPeek: () => void;
}) {
  const isOpening = opening?.id === entry.id;
  const cardBusy = isOpening || peeking;
  const updated = relativeTime(entry.updatedAt);

  return (
    <div className="resume-directory-card jobs-card jobs-card--interactive flex flex-col gap-2.5 p-3.5">
      <div className="flex items-center gap-2.5">
        <Avatar
          seed={entry.ownerAvatarSeed}
          name={entry.ownerDisplayName}
          size={36}
          className="resume-directory-card__avatar shrink-0"
        />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[13.5px] font-semibold leading-tight text-ink">
            {resumeLabel(entry)}
          </h3>
          <p className="truncate text-[length:var(--fs-2xs)] text-ink3">{entry.ownerDisplayName}</p>
        </div>
        <button
          type="button"
          onClick={onPeek}
          disabled={cardBusy}
          aria-label={`Quick peek ${resumeLabel(entry)}`}
          title="Quick peek summary & skills"
          className="grid size-7 shrink-0 place-items-center rounded-md border border-edge bg-panel text-ink3 transition-colors hover:border-edge2 hover:text-ink disabled:opacity-50"
        >
          {peeking ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Eye className="h-3.5 w-3.5" aria-hidden />
          )}
        </button>
      </div>
      <div className="resume-directory-card__meta">
        {updated ? <span>Updated {updated}</span> : null}
        {!isPlaceholderSource(entry) ? (
          <span className="resume-directory-card__file truncate" title={entry.originalFilename}>
            {entry.originalFilename}
          </span>
        ) : null}
      </div>
      <div className="resume-directory-card__actions mt-auto flex gap-1.5">
        <button
          type="button"
          onClick={onView}
          disabled={cardBusy}
          aria-label={
            isOpening && !opening.customize
              ? `Opening ${resumeLabel(entry)}`
              : `View ${resumeLabel(entry)}`
          }
          className="resume-directory-card__secondary h-8 flex-1 rounded-lg border border-edge bg-panel px-3 text-xs font-medium text-ink2 transition-colors hover:border-[color-mix(in_oklab,var(--text)_18%,var(--border))] hover:bg-[var(--jobs-muted-fill)] hover:text-ink disabled:opacity-50"
        >
          {isOpening && !opening.customize ? (
            <Loader2 className="h-3 w-3 animate-spin mx-auto" aria-hidden />
          ) : (
            'View'
          )}
        </button>
        <button
          type="button"
          onClick={onCustomize}
          disabled={cardBusy}
          aria-label={
            isOpening && opening.customize
              ? `Opening ${resumeLabel(entry)} to tailor`
              : `Tailor ${resumeLabel(entry)}`
          }
          className="resume-directory-card__primary inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-[var(--accent-contrast)] transition hover:brightness-95 disabled:opacity-50"
        >
          {isOpening && opening.customize ? (
            <Loader2 className="mx-auto h-3 w-3 animate-spin" aria-hidden />
          ) : (
            <>
              <Sparkles className="h-3 w-3" aria-hidden />
              Tailor
            </>
          )}
        </button>
      </div>
    </div>
  );
}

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
  const peekTitleId = useId();
  const peekRef = useRef<HTMLDivElement>(null);
  useFocusTrap(peekResume !== null, peekRef, { onEscape: () => setPeekResume(null) });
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

  const resultLabel = query.trim()
    ? `${filtered.length} ${filtered.length === 1 ? 'match' : 'matches'}`
    : `${entries.length} public ${entries.length === 1 ? 'résumé' : 'résumés'}`;

  return (
    <div className="resume-directory-shell flex flex-1 flex-col min-h-0">
      <div className="resume-directory-discover shrink-0">
        <div className="resume-directory-discover__copy">
          <h2 className="resume-directory-discover__title">
            <Users className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
            Public résumés
          </h2>
          {!fetching && !loadError && entries.length > 0 ? (
            <div className="resume-directory-discover__meta">
              <span>{resultLabel}</span>
              <span className="resume-directory-discover__meta-sep" aria-hidden>
                ·
              </span>
              <span>Recently updated</span>
            </div>
          ) : null}
        </div>
        <div className="resume-directory-search__box relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3" />
          <input
            type="search"
            value={inputValue}
            onChange={(e) => scheduleQueryChange(e.target.value)}
            aria-label="Search public résumés"
            placeholder="Search by name, title, or file…"
            className={cn(
              'w-full rounded-lg border border-edge bg-panel py-1 pl-8 pr-3 text-ink outline-none',
              'placeholder:text-ink3 focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:ring-2 focus:ring-[var(--jh-glow)]',
              chromeText.sm,
            )}
          />
        </div>
      </div>

      {!fetching && !loadError && entries.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-panel/60 px-3 py-1.5 sm:px-4">
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Filter public résumés by engineering track"
          >
            {DIRECTORY_TRACKS.map((track) => (
              <button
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
          <div className="flex items-center gap-1" role="group" aria-label="Sort public résumés">
            {(
              [
                ['recent', 'Recent'],
                ['title', 'A–Z'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={sortMode === id}
                onClick={() => setSortMode(id)}
                className="resume-focus-chip"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {openError && (
        <div
          className="mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-bad/30 bg-panel px-3 py-1.5 text-bad sm:mx-4"
          role="alert"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p className={cn('flex-1', chromeText.sm)}>{openError}</p>
          <button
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
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  Retry
                </Button>
              }
            />
          </div>
        ) : entries.length === 0 ? (
          <JobsEmptyState
            art="hiring"
            title="No public résumés yet"
            hint="Make one of yours public in Résumé Studio to seed the directory and help others build role-targeted versions."
            className="jobs-card mx-auto mt-4 max-w-2xl"
            actions={
              <Button variant="primary" size="sm" onClick={onOpenStudio}>
                Open Résumé Studio
              </Button>
            }
          />
        ) : (
          <>
            <p className="sr-only" role="status" aria-live="polite">
              Showing public résumés page {currentPage} of {directoryPageCount}.
            </p>
            {filtered.length === 0 ? (
              <JobsEmptyState
                art="search"
                title="No matches"
                hint={`No résumés match “${query}”.`}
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
                <div className="resume-directory-grid resume-directory-grid--enter grid items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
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
        <div
          ref={peekRef}
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={peekTitleId}
          data-testid="directory-quick-peek-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPeekResume(null);
          }}
        >
          <div className="jobs-card flex max-h-[85vh] w-full max-w-2xl flex-col gap-3 overflow-hidden bg-panel p-4 shadow-xl">
            <header className="flex items-start justify-between gap-2 border-b border-edge pb-2.5">
              <div className="min-w-0">
                <h3 id={peekTitleId} className="truncate text-base font-semibold text-ink">
                  {peekResume.title || 'Public résumé'}
                </h3>
                {peekResume.mapping.contact?.headline ? (
                  <p className="truncate text-xs text-ink2">
                    {peekResume.mapping.contact.headline}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setPeekResume(null)}
                aria-label="Close quick peek"
                className="jobs-btn-soft"
                data-icon-only
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </header>

            <div className="grid gap-3 overflow-y-auto pr-1 text-xs">
              {peekResume.mapping.summary ? (
                <div>
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-ink3">
                    Summary
                  </span>
                  <p className="mt-1 leading-relaxed text-ink2">{peekResume.mapping.summary}</p>
                </div>
              ) : null}

              {(peekResume.mapping.skills ?? []).length > 0 ? (
                <div>
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-ink3">
                    Skills ({peekResume.mapping.skills.length})
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {peekResume.mapping.skills.slice(0, 18).map((skill) => (
                      <span key={skill.name} className="resume-chip">
                        {skill.name}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {(peekResume.mapping.experience ?? []).length > 0 ? (
                <div>
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-ink3">
                    Experience ({peekResume.mapping.experience.length})
                  </span>
                  <ul className="mt-1.5 grid gap-2">
                    {peekResume.mapping.experience.slice(0, 4).map((role, idx) => (
                      <li
                        key={`${role.company}-${role.role}-${idx}`}
                        className="rounded-lg border border-edge bg-surface/60 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-ink">
                            {[role.role, role.company].filter(Boolean).join(' · ')}
                          </strong>
                          <span className="text-[11px] text-ink3">
                            {[role.start, role.current ? 'Present' : role.end]
                              .filter(Boolean)
                              .join(' – ')}
                          </span>
                        </div>
                        {(role.bullets ?? [])[0]?.text ? (
                          <p className="mt-1 line-clamp-2 text-ink2">{role.bullets[0]!.text}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            <footer className="flex items-center justify-end gap-2 border-t border-edge pt-2.5">
              <button
                type="button"
                onClick={() => {
                  const chosen = peekResume;
                  setPeekResume(null);
                  onSelect(chosen);
                }}
                className="jobs-btn-soft"
              >
                View in Studio
              </button>
              <button
                type="button"
                onClick={() => {
                  const chosen = peekResume;
                  setPeekResume(null);
                  onCustomize(chosen);
                }}
                className="jobs-btn-hue"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                Tailor this résumé
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </div>
  );
}
