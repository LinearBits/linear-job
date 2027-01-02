import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2Icon, PlusIcon, RadarIcon, SparklesIcon } from 'lucide-react';
import { LoadMoreSentinel, WorkspacePageHeader } from '@linearbits/sdk/ui';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { useCompanyRadar } from '@jobs/hooks/useCompanyRadar';
import { useExcludedCompanies } from '@jobs/hooks/useExcludedCompanies';
import { useRadarWatchlist } from '@jobs/hooks/useRadarWatchlist';
import {
  buildRadarSearchHaystacks,
  filterRadarCompanies,
  findRadarCompany,
  RADAR_WATCHLIST_LIMIT,
  radarReadable,
  type RadarCompany,
} from '@jobs/lib/radar/radarIndex';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '@jobs/shell/settings/settingsPaths';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { jobsAccountScope } from '@jobs/store/jobsAccountScope';
import { AddJobDialog, type JobDraft } from './AddJobDialog';
import { BoardLinks } from './BoardLinks';
import { CompanyList } from './CompanyList';
import { CompanyPanel } from './CompanyPanel';
import { FindFilters } from './FindFilters';
import { useFindParams, type CompanySort } from './findParams';
import { MarketOverview } from './MarketOverview';
import {
  isCountedToday,
  useOpeningCounts,
  type Opening,
  type OpeningSearch,
  type OpeningStats,
} from './openings';
import { RolesList } from './RolesList';

const LinkedJobDrawer = lazy(() =>
  import('@jobs/shell/hub/job-search/LinkedJobDrawer').then((m) => ({
    default: m.LinkedJobDrawer,
  })),
);

const PAGE_SIZE = 40;
/** Companies counted on their own when a list settles, a few to a request. */
const AUTO_COUNT = 12;
const COUNT_BATCH = 6;
const SETTLE_MS = 700;

function sortCompanies(
  companies: RadarCompany[],
  sort: CompanySort,
  stats: ReadonlyMap<string, OpeningStats>,
): RadarCompany[] {
  if (sort === 'name') return companies;
  const field = sort === 'new' ? 'newRoles' : 'openRoles';
  const value = (company: RadarCompany) => stats.get(company.s)?.[field] ?? -1;
  return companies.toSorted((a, b) => value(b) - value(a));
}

/**
 * Companies & Jobs (`/jobs/search`): the company directory with how many roles each
 * employer has open, the titles collected so far, and the same search on every
 * job board. Nothing is crawled: a company is counted when someone looks at it.
 */
export function FindJobsPage() {
  const runtime = useAppRuntime();
  return <FindJobs key={jobsAccountScope(runtime)} />;
}

function FindJobs() {
  const { dataset, error, retry } = useCompanyRadar();
  const { state, set, clear } = useFindParams();
  const counts = useOpeningCounts();
  const { canCount, count, loaded, ready, stats } = counts;
  const watchlist = useRadarWatchlist();
  const pins = useMemo(() => new Set(watchlist.pins), [watchlist.pins]);
  const wide = useMediaQuery('(min-width: 1024px)');
  const [draft, setDraft] = useState<JobDraft | null>(null);
  const query = useDeferredValue(state.q);

  const companies = dataset?.companies;
  const excluded = useExcludedCompanies();
  const listed = useMemo(
    () => companies?.filter((company) => !excluded.has(company.s)),
    [companies, excluded],
  );
  const searchHaystacks = useMemo(
    () => (listed ? buildRadarSearchHaystacks(listed) : undefined),
    [listed],
  );
  const fieldsKey = state.fields.join(',');
  const providersKey = state.providers.join(',');
  const matching = useMemo(() => {
    if (!listed || state.view !== 'companies') return [];
    const industries = fieldsKey ? fieldsKey.split(',') : [];
    const providers = providersKey ? providersKey.split(',') : [];
    const found = filterRadarCompanies(listed, {
      query,
      type: state.type,
      industries,
      providers,
      watchlistOnly: state.watching,
      watchlist: pins,
      searchHaystacks,
    }).filter((company) => {
      const known = loaded.get(company.s);
      return (!state.hiring || known?.newRoles) && (!state.remote || known?.remoteRoles);
    });
    return sortCompanies(found, state.sort, loaded);
  }, [
    listed,
    searchHaystacks,
    loaded,
    pins,
    query,
    state.view,
    state.type,
    fieldsKey,
    providersKey,
    state.watching,
    state.hiring,
    state.remote,
    state.sort,
  ]);

  const listKey = `${query}|${state.type ?? ''}|${state.fields.join()}|${state.providers.join()}|${state.watching}|${state.hiring}|${state.remote}|${state.sort}`;
  const [paging, setPaging] = useState({ key: listKey, size: PAGE_SIZE });
  const size = paging.key === listKey ? paging.size : PAGE_SIZE;
  const shown = useMemo(() => matching.slice(0, size), [matching, size]);

  const statsNow = useRef(stats);
  statsNow.current = stats;
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!canCount || !ready || !shown.length) return;
    const timer = setTimeout(() => {
      const due = shown
        .filter((company) => {
          const known = statsNow.current.get(company.s);
          return (
            radarReadable(company) &&
            !known?.failed &&
            !isCountedToday(known) &&
            !asked.current.has(company.s)
          );
        })
        .slice(0, AUTO_COUNT)
        .map((company) => company.s);
      for (const slug of due) asked.current.add(slug);
      for (let i = 0; i < due.length; i += COUNT_BATCH) void count(due.slice(i, i + COUNT_BATCH));
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [canCount, count, ready, shown]);

  const settledPlace = useSettled(state.place);
  const settledQuery = useSettled(state.q);
  const search = useMemo<OpeningSearch>(
    () => ({
      q: settledQuery.trim(),
      place: settledPlace.trim(),
      type: state.type ?? '',
      remote: state.remote,
      companies: state.watching ? watchlist.pins : undefined,
    }),
    [settledPlace, settledQuery, state.remote, state.type, state.watching, watchlist.pins],
  );
  const searchKey = JSON.stringify(search);
  const [rolePages, setRolePages] = useState({ key: searchKey, pages: 1 });
  const pages = rolePages.key === searchKey ? rolePages.pages : 1;

  const selected = useMemo(
    () => (companies ? findRadarCompany(companies, state.company) : undefined),
    [companies, state.company],
  );
  const unlisted = Boolean(companies && state.company && !selected);
  const openCompany = (company: RadarCompany) => set({ company: company.s }, { push: true });
  const saveRole = (role: Opening | undefined, company: string) => {
    setDraft({ title: role?.title, company, url: role?.url, location: role?.location });
    set({ add: '1' });
  };
  const closeAdd = () => {
    setDraft(null);
    set({ add: '' });
  };

  const panel = selected ? (
    <CompanyPanel
      key={selected.s}
      company={selected}
      counts={counts}
      pinned={pins.has(selected.s)}
      pending={watchlist.pending === selected.s}
      pinsDisabled={watchlist.disabled}
      onToggleWatch={() => void watchlist.toggle(selected.s)}
      onSave={(role) => saveRole(role, selected.n)}
    />
  ) : unlisted ? (
    <UnlistedCompany
      name={state.company}
      onAdd={() => saveRole(undefined, state.company)}
      onClose={() => set({ company: '' })}
    />
  ) : null;

  const filtered = Boolean(
    state.q ||
    (state.view === 'roles'
      ? state.place
      : state.fields.length || state.providers.length || state.hiring) ||
    state.type ||
    state.watching ||
    state.remote,
  );

  return (
    <JobsScrollFrame width="wide" innerClassName="jobs-scroll-frame--editorial">
      <div className="flex w-full min-w-0 flex-col gap-3.5 py-2">
        <WorkspacePageHeader
          variant="inline"
          title="Companies & Jobs"

          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                tabIndex={0}
                type="button"
                onClick={() => openJobsTool('jd-analyzer', { company: selected?.n ?? '' })}
                className="jobs-btn-soft"
              >
                <SparklesIcon className="size-3.5" aria-hidden />
                Analyze JD
              </button>
              <button
                tabIndex={0}
                type="button"
                onClick={() => openJobsTool('company-radar')}
                className="jobs-btn-soft"
              >
                <RadarIcon className="size-3.5" aria-hidden />
                Surge Radar
              </button>
              <button
                tabIndex={0}
                type="button"
                onClick={() => saveRole(undefined, selected?.n ?? '')}
                className="jobs-btn-hue"
              >
                <PlusIcon className="size-4" aria-hidden />
                Add a job
              </button>
            </div>
          }
        />
        <FindFilters
          state={state}
          set={set}
          dataset={dataset}
          watching={watchlist.pins.length}
          hasCounts={loaded.size > 0}
        />
        <BoardLinks
          role={state.q.trim()}
          place={state.view === 'roles' ? state.place.trim() : ''}
        />
        <WatchlistNotice watchlist={watchlist} />
        {excluded.size ? (
          <p className="text-xs text-ink2">
            {excluded.size === 1
              ? '1 company you excluded is left out.'
              : `${excluded.size} companies you excluded are left out.`}{' '}
            <Link className="underline" to={jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.matching)}>
              Change
            </Link>
          </p>
        ) : null}

        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <section
            aria-label={state.view === 'roles' ? 'Open roles' : 'Company directory'}
            className="min-w-0 overflow-hidden rounded-lg border border-edge bg-panel"
          >
            {error ? (
              <p role="alert" className="p-4 text-sm text-bad">
                The company list couldn’t load.{' '}
                <button tabIndex={0} type="button" className="underline" onClick={retry}>
                  Try again
                </button>
              </p>
            ) : !companies ? (
              <p role="status" className="p-6 text-center text-sm text-ink3">
                Loading companies…
              </p>
            ) : state.view === 'roles' ? (
              counts.canRead ? (
                <>
                  <ListBar filtered={filtered} onClear={clear}>
                    Open roles from the last two weeks
                  </ListBar>
                  <RolesList
                    key={searchKey}
                    search={search}
                    pages={pages}
                    companies={companies}
                    excluded={excluded}
                    empty={
                      filtered
                        ? 'No collected title matches. Try the job boards above, or open a company to count its roles.'
                        : 'No titles yet. Open a company to count its roles.'
                    }
                    onMore={() => setRolePages({ key: searchKey, pages: pages + 1 })}
                    onOpenCompany={openCompany}
                    onSave={saveRole}
                  />
                </>
              ) : (
                <p className="p-6 text-center text-sm text-ink2">
                  Sign in to search the titles collected here, or use the job boards above.
                </p>
              )
            ) : !shown.length ? (
              <div className="p-8 text-center">
                <Building2Icon className="mx-auto mb-2 size-7 text-ink3" aria-hidden />
                <p className="text-sm font-medium text-ink">
                  {state.watching && !pins.size
                    ? 'You aren’t watching any companies yet.'
                    : 'No companies match.'}
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {state.q && counts.canRead ? (
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => set({ view: 'roles' })}
                      className="jobs-btn-hue"
                    >
                      Search open roles for “{state.q}”
                    </button>
                  ) : null}
                  <button tabIndex={0} type="button" onClick={clear} className="jobs-btn-soft">
                    Show all companies
                  </button>
                </div>
              </div>
            ) : (
              <>
                <ListBar filtered={filtered} onClear={clear}>
                  {matching.length.toLocaleString()}{' '}
                  {matching.length === 1 ? 'company' : 'companies'}
                </ListBar>
                <CompanyList
                  companies={shown}
                  selected={selected?.s}
                  counts={counts}
                  pins={pins}
                  pending={watchlist.pending}
                  pinsDisabled={watchlist.disabled}
                  onOpen={openCompany}
                  onToggleWatch={(company) => void watchlist.toggle(company.s)}
                />
                {matching.length > shown.length ? (
                  <LoadMoreSentinel
                    loadedCount={shown.length}
                    remaining={matching.length - shown.length}
                    onLoadMore={() => setPaging({ key: listKey, size: size + PAGE_SIZE })}
                  />
                ) : null}
              </>
            )}
          </section>

          {wide ? (
            <aside
              aria-label={selected ? selected.n : 'Overview'}
              className="sticky top-3 max-h-[calc(100dvh-6rem)] min-w-0 overflow-y-auto rounded-lg border border-edge bg-panel"
            >
              {panel ??
                (listed ? (
                  <MarketOverview
                    companies={listed}
                    counts={counts}
                    onPickType={(type) => set({ view: 'companies', type })}
                    onOpen={openCompany}
                  />
                ) : null)}
            </aside>
          ) : null}
        </div>
      </div>

      {!wide && panel && !state.adding ? (
        <SideSheet
          title={selected?.n ?? state.company}
          icon={Building2Icon}
          hue="emerald"
          size="md"
          expandable={false}
          onClose={() => set({ company: '' })}
        >
          {panel}
        </SideSheet>
      ) : null}
      {state.adding ? (
        <AddJobDialog
          draft={draft ?? { company: state.company, title: state.q, url: state.postingUrl }}
          onClose={closeAdd}
        />
      ) : null}
      {state.job ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading role…
            </div>
          }
        >
          <LinkedJobDrawer jobId={state.job} onClose={() => set({ job: '' })} />
        </Suspense>
      ) : null}
    </JobsScrollFrame>
  );
}

/** The value once it has stopped changing, so typing sends one request. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 300);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

function ListBar({
  filtered,
  onClear,
  children,
}: {
  filtered: boolean;
  onClear: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-edge px-3 py-2.5 text-[12px] font-medium text-ink2">
      <span role="status">{children}</span>
      {filtered ? (
        <button tabIndex={0} type="button" onClick={onClear} className="jobs-card__link">
          Clear filters
        </button>
      ) : null}
    </div>
  );
}

function WatchlistNotice({ watchlist }: { watchlist: ReturnType<typeof useRadarWatchlist> }) {
  if (watchlist.issue === 'full')
    return (
      <p role="status" className="text-xs text-warn">
        Your watchlist is full. Stop watching one of your {RADAR_WATCHLIST_LIMIT} companies to add
        another.
      </p>
    );
  if (watchlist.issue === 'save')
    return (
      <p role="alert" className="text-xs text-bad">
        Couldn’t save that change. Try the watch button again.
      </p>
    );
  if (watchlist.issue === 'temporary')
    return (
      <p role="status" className="text-xs text-ink2">
        This watchlist is temporary because browser storage is unavailable.
      </p>
    );
  if (watchlist.unavailable)
    return (
      <p role="status" className="text-xs text-ink2">
        Can’t refresh your watchlist. Showing what this device has.{' '}
        <button
          tabIndex={0}
          type="button"
          className="underline"
          onClick={() => void watchlist.retry()}
        >
          Retry
        </button>
      </p>
    );
  return null;
}

function UnlistedCompany({
  name,
  onAdd,
  onClose,
}: {
  name: string;
  onAdd: () => void;
  onClose: () => void;
}) {
  return (
    <div className="grid gap-3 p-4">
      <h2 className="wrap-anywhere text-base font-semibold text-ink max-lg:sr-only">{name}</h2>
      <p className="text-xs text-ink3">
        This company isn’t in the directory yet. Look for its roles on the job boards:
      </p>
      <BoardLinks role={name} place="" />
      <div className="flex flex-wrap gap-2">
        <button tabIndex={0} type="button" onClick={onAdd} className="jobs-btn-hue">
          Add a role here
        </button>
        <button tabIndex={0} type="button" onClick={onClose} className="jobs-btn-soft">
          Close
        </button>
      </div>
    </div>
  );
}
