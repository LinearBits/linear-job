import { useRadarWatchlist } from '@jobs/hooks/useRadarWatchlist';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCompanyRadar } from '@jobs/hooks/useCompanyRadar';
import { jobsAccountScope } from '@jobs/store/jobsAccountScope';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Bookmark,
  BookmarkCheck,
  Building2,
  ExternalLink,
  Plug,
  Plus,
  Radar,
  Search,
  X,
} from 'lucide-react';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import {
  filterRadarCompanies,
  radarBoardUrl,
  radarProviderLabel,
  RADAR_WATCHLIST_LIMIT,
} from '@jobs/lib/radar/radarIndex';

const PAGE_SIZE = 48;
const TOP_PROVIDERS = [
  'ashby',
  'greenhouse',
  'workday',
  'lever',
  'rippling',
  'workable',
  'smartrecruiters',
];

/**
 * Company Radar (`/jobs/companies`):
 * Client-side directory of 2,325 curated tech employers backed by a static
 * 37 KiB JSON bundle. Users pin 10–30 target companies locally and open live
 * ATS boards directly (or score tabs automatically via Job Companion) — zero
 * central crawler load or database queries.
 */
export function CompaniesPage() {
  return <RadarDirectory key={jobsAccountScope()} />;
}
function RadarDirectory() {
  const { dataset, error, retry } = useCompanyRadar();
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get('q') ?? '';
  const provider = params.get('provider') ?? '';
  const watchlistOnly = params.get('watchlist') === '1';
  const [queryInput, setQueryInput] = useState(urlQuery);
  const lastWrittenQueryRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastWrittenQueryRef.current === urlQuery) {
      lastWrittenQueryRef.current = null;
      return;
    }
    setQueryInput(urlQuery);
  }, [urlQuery]);
  const query = queryInput;
  const changeFilter = (key: string, value: string) => {
    if (key === 'q') {
      lastWrittenQueryRef.current = value;
      setQueryInput(value);
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
    setVisibleCount(PAGE_SIZE);
  };
  const setQuery = (v: string) => changeFilter('q', v);
  const setProvider = (v: string) => changeFilter('provider', v);
  const setWatchlistOnly = (v: boolean) => changeFilter('watchlist', v ? '1' : '');
  const {
    pins: watchlist,
    toggle,
    disabled,
    pending,
    issue,
    unavailable,
    retry: retryWatchlist,
  } = useRadarWatchlist();
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const watchSet = useMemo(() => new Set(watchlist), [watchlist]);

  const filtered = useMemo(() => {
    if (!dataset) return [];
    return filterRadarCompanies(dataset.companies, {
      query,
      provider,
      watchlistOnly,
      watchlist: watchSet,
    });
  }, [dataset, query, provider, watchlistOnly, watchSet]);

  const shown = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 py-4">
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border-default bg-surface-100 p-4 sm:p-5">
        <div className="min-w-0 flex-[1_1_24rem] space-y-1.5">
          <div className="heading-meta inline-flex items-center gap-1.5 rounded-full border border-border-default bg-surface-75 px-2.5 py-0.5 text-foreground-light">
            <Radar className="size-3.5 text-accent" aria-hidden />
            Company Radar
          </div>
          <h1 className="heading-title text-foreground">
            {dataset ? `${dataset.count.toLocaleString()} tech employers` : 'Company Radar'}
          </h1>
          <p className="max-w-2xl text-sm text-foreground-light">
            Check openings on each employer’s careers page. Pin up to {RADAR_WATCHLIST_LIMIT}{' '}
            companies in this browser for quick access.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={JOBS_PATHS.search} className="jobs-btn-hue inline-flex items-center gap-1.5">
            <Plus className="size-4" aria-hidden />
            Save a role
          </Link>
          <Link
            to={`${JOBS_PATHS.settings}/connections#${APPLY_CARDS.extension.id}`}
            className="jobs-btn-soft inline-flex items-center gap-1.5"
          >
            <Plug className="size-4" aria-hidden />
            Job Companion
          </Link>
        </div>
      </header>

      <section
        aria-label="Filter companies"
        className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface-100 p-4"
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-[1_1_16rem]">
            <span className="sr-only">Search companies by name or ATS</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink3"
              aria-hidden
            />
            <input
              id="companies-radar-search"
              name="q"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
              placeholder="Search Anthropic, Cursor, Stripe, Ashby, Greenhouse…"
              className="w-full rounded-lg border border-border-control bg-field py-2 pl-9 pr-8 text-sm text-foreground placeholder:text-foreground-lighter focus:border-accent focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink3 hover:text-ink"
              >
                <X className="size-4" />
              </button>
            ) : null}
          </label>

          <div role="group" aria-label="Scope" className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setWatchlistOnly(false);
              }}
              aria-pressed={!watchlistOnly}
              className={!watchlistOnly ? 'jobs-btn-hue text-xs' : 'jobs-btn-soft text-xs'}
            >
              All ({dataset ? dataset.count.toLocaleString() : '…'})
            </button>
            <button
              type="button"
              onClick={() => {
                setWatchlistOnly(true);
              }}
              aria-pressed={watchlistOnly}
              className={watchlistOnly ? 'jobs-btn-hue text-xs' : 'jobs-btn-soft text-xs'}
            >
              My Watchlist ({watchlist.length}/{RADAR_WATCHLIST_LIMIT})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={!provider}
            onClick={() => {
              setProvider('');
            }}
            className={
              provider === ''
                ? 'rounded-full border border-accent bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent'
                : 'rounded-full border border-border-control bg-control px-2.5 py-1 text-xs text-foreground-light hover:border-border-control-hover hover:text-foreground'
            }
          >
            All platforms
          </button>
          {TOP_PROVIDERS.map((p) => {
            const count = dataset?.providers[p] ?? 0;
            const active = provider === p;
            return (
              <button
                key={p}
                aria-pressed={active}
                type="button"
                onClick={() => {
                  setProvider(active ? '' : p);
                }}
                className={
                  active
                    ? 'rounded-full border border-accent bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent'
                    : 'rounded-full border border-border-control bg-control px-2.5 py-1 text-xs text-foreground-light hover:border-border-control-hover hover:text-foreground'
                }
              >
                {radarProviderLabel(p)} {count ? `(${count})` : ''}
              </button>
            );
          })}
          {dataset ? (
            <select
              id="companies-radar-provider"
              name="provider"
              aria-label="Filter by hiring platform"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="min-w-0 max-w-full rounded-lg border border-border-control bg-field px-2 py-1 text-xs text-foreground-light"
            >
              <option value="">All {Object.keys(dataset.providers).length} platforms</option>
              {Object.entries(dataset.providers)
                .sort(([a], [b]) => radarProviderLabel(a).localeCompare(radarProviderLabel(b)))
                .map(([id, count]) => (
                  <option key={id} value={id}>
                    {radarProviderLabel(id)} ({count})
                  </option>
                ))}
            </select>
          ) : null}
        </div>

        {issue === 'full' ? (
          <p role="status" className="text-xs text-warn">
            Your watchlist is full. Unpin one of your {RADAR_WATCHLIST_LIMIT} companies to add
            another.
          </p>
        ) : null}
      </section>

      {issue === 'save' ? (
        <p role="alert" className="text-sm text-bad">
          Couldn’t save that change. Try the watch button again.
        </p>
      ) : unavailable ? (
        <p role="status" className="text-sm text-ink2">
          Can’t refresh your watchlist. Showing pins from this device.{' '}
          <button type="button" className="underline" onClick={() => void retryWatchlist()}>
            Retry
          </button>
        </p>
      ) : null}
      {issue === 'temporary' ? (
        <p role="status" className="text-sm text-ink2">
          This watchlist is temporary because browser storage is unavailable.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-xl border border-bad/40 bg-bad/10 p-4 text-sm text-bad">
          {error}{' '}
          <button type="button" className="underline" onClick={retry}>
            Try again
          </button>
        </p>
      ) : !dataset ? (
        <p className="py-8 text-center text-sm text-ink3">Loading Company Radar…</p>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-border-default bg-surface-100 p-8 text-center">
          <Building2 className="mx-auto mb-2 size-7 text-ink3" aria-hidden />
          <p className="text-sm font-medium text-ink">
            {watchlistOnly && !watchlist.length
              ? 'No companies pinned to your Radar Watchlist yet.'
              : 'No companies match this filter.'}
          </p>
          <p className="mt-1 text-xs text-ink3">
            {watchlistOnly && !watchlist.length
              ? 'Switch to All and pin a company to get started.'
              : 'Try a different name or clear the filters.'}
          </p>
          <button
            type="button"
            onClick={() => {
              lastWrittenQueryRef.current = '';
              setQueryInput('');
              setParams({}, { replace: true });
              setVisibleCount(PAGE_SIZE);
            }}
            className="jobs-btn-soft mt-3"
          >
            Show all companies
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between text-xs text-ink3">
            <span role="status">
              Showing {shown.length.toLocaleString()} of {filtered.length.toLocaleString()}{' '}
              {filtered.length === 1 ? 'employer' : 'employers'}
            </span>
            {query || provider ? (
              <button
                className="jobs-card__link"
                type="button"
                onClick={() => {
                  lastWrittenQueryRef.current = '';
                  setQueryInput('');
                  setParams(watchlistOnly ? { watchlist: '1' } : {}, {
                    replace: true,
                  });
                  setVisibleCount(PAGE_SIZE);
                }}
              >
                Clear filters
              </button>
            ) : null}
          </div>
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
            {shown.map((company) => {
              const pinned = watchSet.has(company.s);
              const url = radarBoardUrl(company);
              return (
                <li
                  key={company.s}
                  className="flex min-w-0 flex-col justify-between gap-3 rounded-lg border border-border-default bg-surface-100 p-4 transition-colors hover:border-border-control-hover"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="wrap-anywhere text-sm font-semibold text-ink">{company.n}</h3>
                      <p className="mt-0.5 wrap-anywhere text-xs text-ink3">
                        {radarProviderLabel(company.p)}
                        {company.d ? ` · ${company.d}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggle(company.s)}
                      aria-busy={pending === company.s}
                      aria-pressed={pinned}
                      disabled={disabled}
                      aria-label={pinned ? `Unpin ${company.n}` : `Pin ${company.n} to watchlist`}
                      className={
                        pinned
                          ? 'inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-accent bg-accent/10 px-2 py-1 text-xs font-medium text-accent'
                          : 'inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-border-control bg-control px-2 py-1 text-xs text-foreground-light hover:border-border-control-hover hover:text-foreground'
                      }
                    >
                      {pinned ? (
                        <BookmarkCheck className="size-3.5" aria-hidden />
                      ) : (
                        <Bookmark className="size-3.5" aria-hidden />
                      )}
                      {pending === company.s ? 'Saving…' : pinned ? 'Pinned' : 'Watch'}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {url ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="jobs-btn-soft inline-flex items-center gap-1 text-xs"
                      >
                        Open live board
                        <ExternalLink className="size-3" aria-hidden />
                      </a>
                    ) : null}
                    <Link
                      to={`${JOBS_PATHS.search}?company=${encodeURIComponent(company.n)}`}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ink2 hover:bg-panel2 hover:text-ink"
                    >
                      <Plus className="size-3" aria-hidden />
                      Capture role
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
          {filtered.length > shown.length ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                className="jobs-btn-soft"
                onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
              >
                Load more ({(filtered.length - shown.length).toLocaleString()} remaining)
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
