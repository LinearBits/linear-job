import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowUpDown,
  Briefcase,
  Building2,
  Eye,
  LayoutGrid,
  RefreshCw,
  Search,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import { Notice, Skeleton } from '@linearbits/design/components';
import { useToast } from '@linearbits/shared/ui/toast';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { useCompanyWatches } from './useCompanyWatches';
import { Button } from '@linearbits/shared/ui/formControls';
import { Pager } from '@linearbits/shared/ui/Pager';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { companyFilters, type CompanyFilter } from './companyFilters';
import { formatCount } from '@jobs/shell/market/marketUi';
import {
  JobsCommandRow,
  JobsStatPills,
  type JobsStat,
} from '@jobs/design/components/JobsCommandRow';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import {
  DropdownHeader,
  DropdownList,
  DropdownOption,
  FilterDropdown,
} from '@jobs/shell/hub/job-search/FilterDropdown';
import { trackMarket } from '@jobs/shell/market/marketAnalytics';
import { useVisibleRevalidation } from '@jobs/shell/market/useVisibleRevalidation';
import { JOBS_COUNTRY } from '@jobs/hooks/useJobsNavigation';
import { syncTypedQuery } from '@jobs/lib/search/typedQuery';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import {
  deleteCompanyWatch,
  upsertCompanyWatch,
  type CompanyWatchRecord,
} from '@jobs/shell/jobs/data/featuresApi';
import { setCompanyWatched } from '@jobs/shell/hub/job-search/savedJobState';
import {
  ROLE_CATEGORIES,
  isRoleCategory,
  roleLabel,
  type RoleCategory,
} from '@jobs/shell/jobs/data/roleTaxonomy';
import {
  DIRECTORY_SORTS,
  getCompanyDirectory,
  type DirectoryCompany,
  type DirectorySort,
} from './companyDirectoryApi';
import { CompanyCard } from './CompanyCard';
import { PINNED_LIMIT, usePinnedCompanies, type PinnedLoad } from './usePinnedCompanies';
import { SuggestCompanySheet } from './SuggestCompanyPopover';
import { COMPARE_LIMIT, CompareCompaniesSheet, CompareTray, companyKey } from './CompareCompanies';

const PAGE_SIZE = 24;
const DIRECTORY_REFRESH_MS = 5 * 60_000;
const DEFAULT_SORT: DirectorySort = 'open';
const SORT_OPTIONS = [
  { value: 'open', label: 'Most open' },
  { value: 'new', label: 'Newest this week' },
  { value: 'name', label: 'A–Z' },
] as const satisfies readonly { value: DirectorySort; label: string }[];

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'ready';
      key: string;
      companies: DirectoryCompany[];
      total: number;
      refreshing: boolean;
      staleError: boolean;
    };

/** The directory, or only the companies you starred or get alerts for (`?view=`). */
type DirectoryView = 'all' | 'starred' | 'watching';

function readView(raw: string | null): DirectoryView {
  return raw === 'starred' || raw === 'watching' ? raw : 'all';
}

/** Find jobs hides a company by its lower-cased name (`prefs.hiddenCompanies`). */
function hiddenKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Watched companies, not watches: two watched boards of one employer count once. */
function watchedCompanyCount(watches: readonly CompanyWatchRecord[]): number {
  return new Set(watches.map((watch) => watch.employerId || watch.companyId)).size;
}

function isSort(value: string | null): value is DirectorySort {
  return (DIRECTORY_SORTS as readonly (string | null)[]).includes(value);
}

function readPage(raw: string | null): number {
  const page = Number(raw);
  return Number.isInteger(page) && page > 1 ? page - 1 : 0;
}

/** As many ~19rem columns as fit: three on most desktops, one on phones. */
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3';

function DirectorySkeleton() {
  return (
    <ul className={GRID} aria-hidden>
      {Array.from({ length: 8 }, (_, index) => (
        <li key={index}>
          <Skeleton className="h-24 rounded-[calc(var(--radius)+0.25rem)]" />
        </li>
      ))}
    </ul>
  );
}

/** Every employer with open tech roles, searchable and filterable by role. */
export function CompaniesPage({ country = JOBS_COUNTRY }: { country?: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';
  const rawRole = searchParams.get('role');
  const role: RoleCategory | null = isRoleCategory(rawRole) ? rawRole : null;
  const rawSort = searchParams.get('sort');
  const sort: DirectorySort = isSort(rawSort) ? rawSort : DEFAULT_SORT;
  const page = readPage(searchParams.get('page'));
  const requestedView = readView(searchParams.get('view'));

  const [draft, setDraft] = useState(urlQuery);
  const [reload, setReload] = useState(0);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const { prefs, update: updatePrefs, toggleStarCompany } = useJobsUiPrefs();
  const signedIn = useSignedIn();
  const { push: toast } = useToast();
  const starredSet = useMemo(() => new Set(prefs.starredCompanies), [prefs.starredCompanies]);
  const hiddenSet = useMemo(() => new Set(prefs.hiddenCompanies), [prefs.hiddenCompanies]);
  const queryKey = JSON.stringify([urlQuery, role, sort, page]);
  const markRead = useVisibleRevalidation(DIRECTORY_REFRESH_MS, () => setReload((n) => n + 1));
  const searchId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLSpanElement>(null);
  const {
    watches,
    setWatches,
    failed: watchesFailed,
    retry: retryWatches,
  } = useCompanyWatches(signedIn);
  const [suggestOpen, setSuggestOpen] = useState(false);
  // Compare picks are snapshots, so they survive search, role and page changes.
  const [compare, setCompare] = useState<DirectoryCompany[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [quickSlice, setQuickSlice] = useState<CompanyFilter>('all');
  // A starred or watched view with nothing left in it falls back to the directory.
  const view: DirectoryView =
    requestedView === 'starred' && prefs.starredCompanies.length > 0
      ? 'starred'
      : requestedView === 'watching' && (watches?.length ?? 0) > 0
        ? 'watching'
        : 'all';
  const showPinned = view !== 'all';
  // A shared ?view=watching link waits for the account's watches instead of
  // flashing the whole directory first.
  const awaitingWatches =
    requestedView === 'watching' && signedIn && watches === null && !watchesFailed;
  const watchKeys = useMemo(
    () => (watches ?? []).map((watch) => watch.companyId).reverse(),
    [watches],
  );
  const pinned = usePinnedCompanies({
    enabled: showPinned,
    pins: view === 'watching' ? watchKeys : prefs.starredCompanies,
    role,
    sort,
    country,
    query: urlQuery,
    reload,
  });

  const compareKeys = useMemo(() => new Set(compare.map(companyKey)), [compare]);
  const compareFull = compare.length >= COMPARE_LIMIT;
  const toggleCompare = (company: DirectoryCompany) =>
    setCompare((current) => {
      const key = companyKey(company);
      if (current.some((item) => companyKey(item) === key)) {
        return current.filter((item) => companyKey(item) !== key);
      }
      return current.length >= COMPARE_LIMIT ? current : [...current, company];
    });
  const removeCompare = (key: string) => {
    if (compare.length === 1) searchRef.current?.focus();
    setCompare((current) => current.filter((item) => companyKey(item) !== key));
  };
  // The freshest numbers for a pick still on screen; the snapshot otherwise.
  const visible = [
    ...(load.status === 'ready' ? load.companies : []),
    ...(pinned.status === 'ready' ? pinned.companies : []),
  ];
  const compared = compare.map(
    (item) => visible.find((company) => companyKey(company) === companyKey(item)) ?? item,
  );
  useEffect(() => {
    if (compare.length < 2) setCompareOpen(false);
  }, [compare.length]);

  const setView = (next: DirectoryView) => update({ view: next === 'all' ? null : next });

  // The toasts' Undo runs after later renders: it reads the latest watches here
  // and always names the state it wants, so it can never repeat the action.
  const watchesRef = useRef(watches);
  watchesRef.current = watches;
  /** The account's watches on any of this employer's boards. */
  const watchesOf = (company: DirectoryCompany, list = watchesRef.current) => {
    const boards = new Set(company.boardIds?.length ? company.boardIds : [company.id]);
    return (list ?? []).filter((watch) => boards.has(watch.companyId));
  };

  /**
   * New-role alerts on or off, optimistic, with Undo; job search's state
   * follows. Turning alerts off keeps the removed watches, so Undo puts each
   * back on its own board with its own role, remote and keyword filters.
   */
  const setWatch = (
    company: DirectoryCompany,
    want: boolean,
    undo?: { restore?: readonly CompanyWatchRecord[] },
  ) => {
    if (!signedIn) return;
    const existing = watchesOf(company);
    if (want === existing.length > 0) return;
    const targets: readonly CompanyWatchRecord[] = want
      ? (undo?.restore ?? [
          {
            id: '',
            companyId: company.id,
            companyName: company.name,
            companySlug: company.slug,
            roleCategories: [],
            remoteOnly: false,
            keyword: '',
            active: true,
            activeJobs: company.openRoles,
            createdAt: new Date().toISOString(),
          },
        ])
      : existing;
    const pendingId = (companyId: string) => `pending:${companyId}`;
    if (want) {
      setWatches((current) => [
        ...targets.map((watch) => ({ ...watch, id: pendingId(watch.companyId) })),
        ...(current ?? []),
      ]);
    } else {
      // A watch made from a role on a feed board belongs to the same card.
      const gone = new Set(existing.map((watch) => watch.id));
      setWatches((current) => (current ?? []).filter((watch) => !gone.has(watch.id)));
    }
    void (async () => {
      let ok: boolean;
      if (want) {
        const results = await Promise.all(
          targets.map((watch) =>
            upsertCompanyWatch({
              companyId: watch.companyId,
              roleCategories: watch.roleCategories,
              remoteOnly: watch.remoteOnly,
              keyword: watch.keyword,
            }),
          ),
        );
        ok = results.every((res) => res.ok);
        // Each saved watch replaces its placeholder; a failed one is dropped.
        const saved = new Map(
          results.flatMap((res, index) => {
            const target = targets[index];
            const watch = res.ok ? res.data?.watch : undefined;
            // An upsert does not say which card the board belongs to; a
            // restored watch keeps the employer it was listed with.
            return watch && target
              ? [
                  [
                    pendingId(target.companyId),
                    target.employerId && !watch.employerId
                      ? { ...watch, employerId: target.employerId }
                      : watch,
                  ] as const,
                ]
              : [];
          }),
        );
        setWatches((current) =>
          (current ?? []).flatMap((item) => {
            if (!item.id.startsWith('pending:')) return [item];
            const watch = saved.get(item.id);
            return watch ? [watch] : [];
          }),
        );
        results.forEach((res, index) => {
          const target = targets[index];
          if (res.ok && target) setCompanyWatched(target.companyId, true);
        });
      } else {
        const results = await Promise.all(
          existing.map((watch) => deleteCompanyWatch(watch.companyId)),
        );
        ok = results.every((res) => res.ok || res.status === 404);
        if (!ok) {
          setWatches((current) => [
            ...existing,
            ...(current ?? []).filter((watch) => !existing.includes(watch)),
          ]);
        } else {
          for (const watch of existing) setCompanyWatched(watch.companyId, false);
        }
      }
      if (!ok) {
        toast(
          want
            ? `Couldn’t turn on alerts for ${company.name}. Try again.`
            : `Couldn’t turn off alerts for ${company.name}. Try again.`,
          'error',
        );
        return;
      }
      if (undo) return;
      toast(
        want
          ? `You’ll get an alert when ${company.name} posts new roles`
          : `Alerts off for ${company.name}`,
        want ? 'success' : 'info',
        {
          label: 'Undo',
          onClick: () =>
            want ? setWatch(company, false, {}) : setWatch(company, true, { restore: existing }),
        },
      );
    })();
  };

  /** Hide or show a company's roles in Find jobs, with Undo. */
  const setHidden = (company: DirectoryCompany, hide: boolean, undoing = false) => {
    const key = hiddenKey(company.name);
    if (!key) return;
    updatePrefs((prev) => {
      const without = prev.hiddenCompanies.filter((item) => item !== key);
      return { ...prev, hiddenCompanies: hide ? [...without, key].slice(-100) : without };
    });
    if (undoing) return;
    toast(
      hide
        ? `${company.name} roles are hidden from Find jobs`
        : `${company.name} roles show in Find jobs again`,
      'info',
      { label: 'Undo', onClick: () => setHidden(company, !hide, true) },
    );
  };
  const cardProps = (company: DirectoryCompany) => {
    const watching = watchesOf(company, watches).length > 0;
    const hiddenFromSearch = hiddenSet.has(hiddenKey(company.name));
    return {
      watching,
      onToggleWatch: signedIn ? (item: DirectoryCompany) => setWatch(item, !watching) : undefined,
      hiddenFromSearch,
      onToggleHidden: (item: DirectoryCompany) => setHidden(item, !hiddenFromSearch),
    };
  };

  /** Update the shareable view; any filter change returns to the first page. */
  const update = (changes: Record<string, string | null>, keepPage = false) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        if (!keepPage) next.delete('page');
        return next;
      },
      { replace: true },
    );

  /** Search runs as you type; Enter or the button applies it at once. */
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();
    if (text === urlQuery.trim()) return;
    if (text) trackMarket('company_search');
    update({ q: text || null });
  };

  const clearSearch = () => {
    setDraft('');
    if (urlQuery) update({ q: null });
  };

  const latest = useRef({ urlQuery, update });
  latest.current = { urlQuery, update };
  const currentUrlQuery = useRef(urlQuery);
  currentUrlQuery.current = urlQuery;
  useEffect(() => {
    setDraft((current) => syncTypedQuery(current, urlQuery));
  }, [urlQuery]);
  useEffect(() => {
    const text = draft.trim();
    if (text === urlQuery.trim()) return;
    const timer = window.setTimeout(() => {
      if (currentUrlQuery.current !== urlQuery) return;
      if (text) trackMarket('company_search');
      latest.current.update({ q: text || null });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draft, urlQuery]);

  useEffect(() => {
    const controller = new AbortController();
    markRead();
    setLoad((current) =>
      current.status === 'ready' && current.key === queryKey
        ? { ...current, refreshing: true, staleError: false }
        : { status: 'loading' },
    );
    const failed = () => {
      if (controller.signal.aborted) return;
      setLoad((current) =>
        current.status === 'ready' && current.key === queryKey
          ? { ...current, refreshing: false, staleError: true }
          : { status: 'error' },
      );
    };
    getCompanyDirectory(
      { q: urlQuery, role, sort, country, limit: PAGE_SIZE, offset: page * PAGE_SIZE },
      controller.signal,
    ).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        setLoad({
          status: 'ready',
          key: queryKey,
          companies: result.companies,
          total: result.total,
          refreshing: false,
          staleError: false,
        });
      } else {
        failed();
      }
    }, failed);
    return () => controller.abort();
  }, [country, markRead, page, queryKey, reload, role, sort, urlQuery]);

  const pageCount = load.status === 'ready' ? Math.ceil(load.total / PAGE_SIZE) : 0;
  const filtered = Boolean(urlQuery || role);
  // A shared or stale ?page past the last one comes back empty; move to the last real page.
  const pastEnd =
    load.status === 'ready' && load.companies.length === 0 && page > 0 && page >= pageCount;
  useEffect(() => {
    if (!pastEnd) return;
    const last = Math.max(0, pageCount - 1);
    latest.current.update({ page: last > 0 ? String(last + 1) : null }, true);
  }, [pastEnd, pageCount]);

  const keyedNoun = view === 'watching' ? 'watched' : 'starred';
  const heading = awaitingWatches
    ? 'Watched companies'
    : showPinned
      ? pinned.status === 'ready'
        ? `${formatCount(pinned.companies.length)} ${keyedNoun} ${pinned.companies.length === 1 ? 'company' : 'companies'}${role ? ` hiring ${roleLabel(role)} roles` : ''}`
        : view === 'watching'
          ? 'Watched companies'
          : 'Starred companies'
      : load.status === 'ready'
        ? `${formatCount(load.total)} ${load.total === 1 ? 'company' : 'companies'}${role ? ` hiring ${roleLabel(role)} roles` : ''}`
        : 'Companies';
  const stats: JobsStat[] = [];
  if (prefs.starredCompanies.length > 0) {
    stats.push({
      id: 'starred',
      label: 'starred',
      value: formatCount(prefs.starredCompanies.length),
      hue: 'amber',
      icon: Star,
      active: view === 'starred',
      onClick: () => setView(view === 'starred' ? 'all' : 'starred'),
      title: view === 'starred' ? 'Show every company' : 'Show only starred companies',
    });
  }
  if (watches && watches.length > 0) {
    stats.push({
      id: 'watching',
      label: 'watching',
      value: formatCount(watchedCompanyCount(watches)),
      hue: 'violet',
      icon: Eye,
      active: view === 'watching',
      onClick: () => setView(view === 'watching' ? 'all' : 'watching'),
      title: view === 'watching' ? 'Show every company' : 'Show only companies you get alerts for',
    });
  }
  const quickFilters = useMemo(
    () => companyFilters(load.status === 'ready' ? load.companies : []),
    [load],
  );
  const slicedCompanies = quickFilters.find((filter) => filter.id === quickSlice)!.companies;
  const roleVisual = role ? ROLE_VISUALS[role] : null;
  const sortLabel = SORT_OPTIONS.find((option) => option.value === sort)?.label ?? null;

  return (
    <div className="space-y-3">
      <form
        role="search"
        aria-label="Find companies"
        onSubmit={submitSearch}
        className="jobs-hero-search jobs-hero-search--bar"
      >
        <div className="jobs-hero-search__field jobs-hero-search__field--what">
          <Search className="jobs-hero-search__icon" aria-hidden />
          <label htmlFor={searchId} className="sr-only">
            Search companies
          </label>
          <input
            ref={searchRef}
            id={searchId}
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && draft) {
                event.preventDefault();
                clearSearch();
              }
            }}
            placeholder="Company name"
            className="jobs-hero-search__input"
          />
          {draft ? (
            <button
              type="button"
              onClick={() => {
                clearSearch();
                searchRef.current?.focus();
              }}
              aria-label="Clear company search"
              className="absolute right-2 grid size-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
        <span aria-hidden className="jobs-hero-search__divider" />
        <div className="jobs-hero-search__pick">
          <FilterDropdown
            label="Hiring for"
            value={role ? roleLabel(role) : null}
            active={role !== null}
            icon={roleVisual?.icon ?? LayoutGrid}
            width={260}
            onClear={() => update({ role: null })}
          >
            {(close) => (
              <>
                <DropdownHeader title="Hiring for" />
                <DropdownList ariaLabel="Hiring for">
                  <DropdownOption
                    selected={role === null}
                    label="All tech roles"
                    icon={LayoutGrid}
                    onSelect={() => {
                      update({ role: null });
                      close();
                    }}
                  />
                  {ROLE_CATEGORIES.map((category) => (
                    <DropdownOption
                      key={category}
                      selected={role === category}
                      label={roleLabel(category)}
                      icon={ROLE_VISUALS[category].icon}
                      onSelect={() => {
                        update({ role: category });
                        close();
                      }}
                    />
                  ))}
                </DropdownList>
              </>
            )}
          </FilterDropdown>
        </div>
        <button type="submit" className="jobs-hero-search__go">
          Search
        </button>
      </form>
      <JobsCommandRow
        hue="sky"
        headingLevel={2}
        className="jobs-cmd--phone-actions-top"
        title={
          <span
            ref={resultsRef}
            tabIndex={-1}
            aria-live="polite"
            className="tabular-nums focus:outline-none"
          >
            {heading}
          </span>
        }
        subtitle={country ? `Hiring in ${country}` : 'Hiring in every market'}
        stats={stats.length > 0 ? <JobsStatPills label="Your companies" items={stats} /> : null}
        actions={
          <>
            <FilterDropdown
              label="Sort"
              value={sortLabel}
              ariaLabel={sortLabel ? `Sort: ${sortLabel}` : 'Sort'}
              icon={ArrowUpDown}
              variant="quiet"
              width={220}
              className="jobs-cmd-phone-icon"
            >
              {(close) => (
                <DropdownList ariaLabel="Sort companies">
                  {SORT_OPTIONS.map((option) => (
                    <DropdownOption
                      key={option.value}
                      selected={sort === option.value}
                      label={option.label}
                      onSelect={() => {
                        update({ sort: option.value === DEFAULT_SORT ? null : option.value });
                        close();
                      }}
                    />
                  ))}
                </DropdownList>
              )}
            </FilterDropdown>
            <MoreMenu hue="sky" className="jobs-cmd-phone-icon">
              {(close) => (
                <>
                  <MenuItem
                    icon={Building2}
                    hue="sky"
                    label="Suggest a company"
                    hint="A careers board we should track"
                    close={close}
                    opensDialog
                    onClick={() => setSuggestOpen(true)}
                  />
                  <MenuItem
                    icon={Briefcase}
                    hue="teal"
                    label="Find jobs"
                    hint="Search every open role"
                    to={JOBS_PATHS.search}
                    close={close}
                  />
                  <MenuItem
                    icon={TrendingUp}
                    hue="violet"
                    label="Hiring trends"
                    hint="Who is hiring, and for what"
                    to={JOBS_PATHS.market}
                    close={close}
                  />
                </>
              )}
            </MoreMenu>
          </>
        }
      />

      {showPinned ? (
        <PinnedResults
          kind={view === 'watching' ? 'watching' : 'starred'}
          pinned={pinned}
          pinCount={view === 'watching' ? watchKeys.length : prefs.starredCompanies.length}
          role={role}
          filtered={Boolean(urlQuery)}
          starredSet={starredSet}
          onToggleStar={toggleStarCompany}
          compareKeys={compareKeys}
          compareFull={compareFull}
          onToggleCompare={toggleCompare}
          cardProps={cardProps}
          onRetry={() => setReload((n) => n + 1)}
          onShowAll={() => setView('all')}
        />
      ) : awaitingWatches ? (
        <DirectorySkeleton />
      ) : (
        <>
          {requestedView === 'watching' && watchesFailed ? (
            <JobsInlineError
              message="Could not load your watched companies."
              onRetry={retryWatches}
            />
          ) : null}
          {load.status === 'ready' && load.staleError ? (
            <Notice
              compact
              badge="Not refreshed"
              badgeTone="warning"
              title="Showing the last company results"
              actions={
                <Button variant="ghost" size="xs" onClick={() => setReload((n) => n + 1)}>
                  <RefreshCw className="size-3.5" aria-hidden />
                  Retry
                </Button>
              }
            />
          ) : null}
          {load.status === 'ready' && load.refreshing ? (
            <p
              role="status"
              className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3"
            >
              <RefreshCw className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
              Updating company directory…
            </p>
          ) : null}
          {load.status === 'loading' || pastEnd ? <DirectorySkeleton /> : null}
          {load.status === 'error' ? (
            <Notice
              badge="Unavailable"
              badgeTone="warning"
              title="The company directory didn’t load"
              description="Try again in a moment. Job search still works."
              actions={
                <Button variant="ghost" size="sm" onClick={() => setReload((n) => n + 1)}>
                  <RefreshCw className="size-3.5" aria-hidden />
                  Try again
                </Button>
              }
            />
          ) : null}
          {load.status === 'ready' && load.companies.length === 0 && !pastEnd ? (
            <div className="jobs-card flex min-w-0 flex-col">
              <JobsEmptyState
                art={filtered ? 'search' : 'hiring'}
                title={
                  urlQuery
                    ? `No companies match “${urlQuery}”`
                    : role
                      ? `No companies are hiring for ${roleLabel(role)} right now`
                      : 'No companies are hiring yet'
                }
                hint={
                  urlQuery
                    ? role
                      ? `Try a shorter name, or look beyond ${roleLabel(role)} roles.`
                      : 'Try a shorter name or part of it.'
                    : role
                      ? 'Try another role, or see every company hiring.'
                      : 'Companies appear here as soon as their tech roles are imported.'
                }
                actions={
                  filtered ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setDraft('');
                        update({ q: null, role: null });
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : null}
          {load.status === 'ready' && load.companies.length > 0 ? (
            <>
              <div
                data-testid="companies-quick-slice-bar"
                className="flex min-w-0 items-center gap-1 overflow-x-auto border-b border-[var(--jobs-hairline)]"
                role="group"
                aria-label="Quick company filters"
              >
                {quickFilters.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={quickSlice === chip.id}
                    onClick={() => setQuickSlice(chip.id)}
                    aria-description={
                      String(chip.companies.length) +
                      (chip.companies.length === 1
                        ? ' company on this page'
                        : ' companies on this page')
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-2.5 py-2 text-[length:var(--fs-xs)] font-medium text-ink3 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-pressed:border-accent aria-pressed:text-ink"
                  >
                    {chip.label}
                    <span
                      aria-hidden
                      className="rounded bg-[var(--jobs-muted-fill)] px-1.5 tabular-nums"
                    >
                      {formatCount(chip.companies.length)}
                    </span>
                  </button>
                ))}
              </div>
              {(() => {
                if (slicedCompanies.length === 0) {
                  return (
                    <div
                      data-testid="companies-empty-slice-recovery"
                      className="rounded-lg border border-dashed border-[var(--jobs-hairline)] px-4 py-3 text-[length:var(--fs-xs)] text-ink3"
                    >
                      No companies on this page match.{' '}
                      <button
                        type="button"
                        onClick={() => setQuickSlice('all')}
                        className="font-medium text-ink2 underline hover:text-ink"
                      >
                        Reset filter
                      </button>
                    </div>
                  );
                }
                return (
                  <ul className={GRID}>
                    {slicedCompanies.map((company) => {
                      const starKey = company.slug || company.id;
                      return (
                        <CompanyCard
                          key={starKey}
                          company={company}
                          role={role}
                          starred={starredSet.has(starKey)}
                          onToggleStar={toggleStarCompany}
                          comparing={compareKeys.has(starKey)}
                          compareFull={compareFull}
                          onToggleCompare={toggleCompare}
                          {...cardProps(company)}
                        />
                      );
                    })}
                  </ul>
                );
              })()}
              {pageCount > 1 ? (
                <Pager
                  page={page}
                  pageCount={pageCount}
                  label="Company pages"
                  onPageChange={(next) => {
                    update({ page: next > 0 ? String(next + 1) : null }, true);
                    resultsRef.current?.focus();
                  }}
                />
              ) : null}
            </>
          ) : null}
        </>
      )}
      <CompareTray
        companies={compared}
        onRemove={removeCompare}
        onClear={() => {
          searchRef.current?.focus();
          setCompare([]);
        }}
        onOpen={() => setCompareOpen(true)}
      />
      {compareOpen && compared.length >= 2 ? (
        <CompareCompaniesSheet
          companies={compared}
          role={role}
          starred={starredSet}
          onToggleStar={toggleStarCompany}
          onRemove={removeCompare}
          onClose={() => setCompareOpen(false)}
        />
      ) : null}
      <SuggestCompanySheet
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
        onPromoted={() => setReload((n) => n + 1)}
      />
    </div>
  );
}

function PinnedResults({
  kind,
  pinned,
  pinCount,
  role,
  filtered,
  starredSet,
  onToggleStar,
  compareKeys,
  compareFull,
  onToggleCompare,
  cardProps,
  onRetry,
  onShowAll,
}: {
  kind: 'starred' | 'watching';
  pinned: PinnedLoad;
  pinCount: number;
  role: RoleCategory | null;
  filtered: boolean;
  starredSet: ReadonlySet<string>;
  onToggleStar: (key: string) => void;
  compareKeys: ReadonlySet<string>;
  compareFull: boolean;
  onToggleCompare: (company: DirectoryCompany) => void;
  cardProps: (company: DirectoryCompany) => Partial<Parameters<typeof CompanyCard>[0]>;
  onRetry: () => void;
  onShowAll: () => void;
}) {
  const noun = kind === 'watching' ? 'watched' : 'starred';
  if (pinned.status === 'loading' || pinned.status === 'idle') return <DirectorySkeleton />;
  if (pinned.status === 'error') {
    return (
      <Notice
        badge="Unavailable"
        badgeTone="warning"
        title={`Your ${noun} companies didn’t load`}
        description="Try again in a moment. The full directory still works."
        actions={
          <Button variant="ghost" size="sm" onClick={onRetry}>
            <RefreshCw className="size-3.5" aria-hidden />
            Try again
          </Button>
        }
      />
    );
  }
  const notes = [
    pinned.notHiring > 0
      ? `${formatCount(pinned.notHiring)} ${noun} ${pinned.notHiring === 1 ? 'company has' : 'companies have'} no open ${role ? `${roleLabel(role)} ` : 'tech '}roles right now.`
      : null,
    pinCount > PINNED_LIMIT ? `Showing your ${PINNED_LIMIT} most recent.` : null,
  ].filter(Boolean);
  return (
    <>
      {notes.length > 0 ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">{notes.join(' ')}</p>
      ) : null}
      {pinned.companies.length > 0 ? (
        <ul className={GRID}>
          {pinned.companies.map((company) => {
            const key = company.slug || company.id;
            return (
              <CompanyCard
                key={key}
                company={company}
                role={role}
                starred={starredSet.has(key)}
                onToggleStar={onToggleStar}
                comparing={compareKeys.has(key)}
                compareFull={compareFull}
                onToggleCompare={onToggleCompare}
                {...cardProps(company)}
              />
            );
          })}
        </ul>
      ) : (
        <div className="jobs-card flex min-w-0 flex-col">
          <JobsEmptyState
            art={filtered ? 'search' : 'hiring'}
            title={filtered ? `No ${noun} company matches` : `No ${noun} company is hiring here`}
            hint={
              filtered
                ? 'Try a shorter name, or show every company.'
                : `${kind === 'watching' ? 'Watched' : 'Starred'} companies show up again as soon as they post matching roles.`
            }
            actions={
              <Button variant="ghost" size="sm" onClick={onShowAll}>
                Show all companies
              </Button>
            }
          />
        </div>
      )}
    </>
  );
}
