import { useEffect, useRef, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpenCheckIcon, RefreshCwIcon, ScaleIcon, SearchIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Notice } from '@linearbits/design/components';
import { useVisibleRevalidation } from '@jobs/shell/market/useVisibleRevalidation';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { Button } from '@linearbits/shared/ui/formControls';
import { relativeTime } from '@linearbits/shared/ui';
import { JOBS_COUNTRY } from '@jobs/hooks/useJobsNavigation';
import {
  NoteLine,
  WindowDropdown,
  marketViewPanelProps,
  type MarketViewPanel,
} from '@jobs/shell/market/marketUi';
import { JobsCommandRow, JobsLiveDot } from '@jobs/design/components/JobsCommandRow';
import {
  FoldedStatPills,
  MenuItem,
  MenuLabel,
  MoreMenu,
} from '@jobs/shell/hub/shared/JobsCondense';
import {
  DropdownHeader,
  DropdownList,
  DropdownOption,
} from '@jobs/shell/hub/job-search/FilterDropdown';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { jobSearchPath } from '@jobs/shell/market/marketPaths';
import { trackMarket } from '@jobs/shell/market/marketAnalytics';
import { isRoleCategory, roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import {
  defaultSalaryCurrency,
  getSalaryInsights,
  SALARY_CURRENCIES,
  titleSearchKey,
} from './salaryInsightsApi';
import { SalaryRoleFilter } from './SalaryRoleFilter';
import { SalaryMethodology } from './SalaryMethodology';
import { OfferComparison } from './OfferComparison';
import {
  DEFAULT_SALARY_WINDOW,
  SALARY_WINDOWS,
  SalaryInsightsBody,
  SalaryLoadingState,
  currencyOptions,
  readWindow,
  salaryStats,
} from './SalaryInsightsBody';

/** Pause after the last keystroke before a title search goes to the server. */
const TITLE_SEARCH_DEBOUNCE_MS = 300;
/** The server's limit on a title search. */
const TITLE_SEARCH_MAX_LENGTH = 120;
/** How long after older figures arrive to look once for the newer ones. */
const STALE_RECHECK_MS = 20_000;

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'ready';
      data: SalaryInsightsResponse;
      role: RoleCategory | null;
      /** The title search `data.titles` answers ('' for the top titles). */
      search: string;
      refreshing: boolean;
      staleError: boolean;
    };

/** Pay for tech roles from disclosed ranges in the postings Jobs tracks. */
export function SalaryInsightsPage({
  country = JOBS_COUNTRY,
  views,
  viewPanel,
}: {
  country?: string;
  /** The Trends ⇄ Salaries switch, shown in this page's command row. */
  views?: ReactNode;
  /** The tab panel `views` controls: this page's body below the command row. */
  viewPanel?: MarketViewPanel;
}) {
  const { queryClient } = useAppRuntime();
  const [searchParams, setSearchParams] = useSearchParams();
  const windowValue = readWindow(searchParams.get('window'));
  const windowDays = Number(windowValue);
  const rawRole = searchParams.get('role');
  const role: RoleCategory | null = isRoleCategory(rawRole) ? rawRole : null;
  const rawCurrency = searchParams.get('currency');
  const currency =
    rawCurrency && (SALARY_CURRENCIES as readonly string[]).includes(rawCurrency)
      ? rawCurrency
      : defaultSalaryCurrency(country);
  const search = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(search);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const recheckedRef = useRef<string | null>(null);
  const [offersOpen, setOffersOpen] = useState(false);
  const [methodOpen, setMethodOpen] = useState(false);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(
    () => () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    },
    [],
  );

  const titleQuery = search.trim();
  const salaryQuery = useQuery(
    {
      queryKey: [
        'jobs',
        'salaryInsights',
        country,
        currency,
        windowDays,
        role,
        titleQuery,
        reloadKey,
      ],
      staleTime: 0,
      placeholderData: keepPreviousData,
      queryFn: async ({ signal }) => {
        setPreparing(false);
        const result = await getSalaryInsights({
          country,
          currency,
          windowDays,
          role,
          titleQuery,
          onPreparing: () => {
            if (!signal.aborted) setPreparing(true);
          },
          signal,
        });
        if (!signal.aborted) setPreparing(false);
        if (!result) throw new Error('Salary insights unavailable');
        return { data: result, role, search: titleQuery };
      },
    },
    queryClient,
  );
  const lastSalaryRef = useRef<typeof salaryQuery.data>(undefined);
  if (salaryQuery.data !== undefined) lastSalaryRef.current = salaryQuery.data;
  const displayedSalary = salaryQuery.data ?? lastSalaryRef.current;
  const load: Load = displayedSalary
    ? {
        status: 'ready',
        data: displayedSalary.data,
        role: displayedSalary.role,
        search: displayedSalary.search,
        refreshing: salaryQuery.isFetching,
        staleError: salaryQuery.isError,
      }
    : salaryQuery.isError
      ? { status: 'error' }
      : { status: 'loading' };
  const markRead = useVisibleRevalidation(
    10 * 60_000,
    () => setReloadKey((key) => key + 1),
    load.status !== 'ready' || !load.data.preview,
  );
  useEffect(() => {
    if (salaryQuery.isFetching) markRead();
  }, [markRead, salaryQuery.isFetching]);

  // Older figures come with a newer set already being computed: look once
  // more shortly, so the page catches up without a manual refresh.
  const staleSince = load.status === 'ready' && load.data.stale ? load.data.generatedAt : null;
  useEffect(() => {
    if (!staleSince || recheckedRef.current === staleSince) return undefined;
    const timer = setTimeout(() => {
      recheckedRef.current = staleSince;
      setReloadKey((key) => key + 1);
    }, STALE_RECHECK_MS);
    return () => clearTimeout(timer);
  }, [staleSince]);

  /** Shareable view state lives in the URL; defaults stay absent. */
  const setParam = (key: string, value: string | null) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  const changeRole = (next: RoleCategory | null) => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    setSearchInput('');
    trackMarket('salary_role');
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        if (next) params.set('role', next);
        else params.delete('role');
        params.delete('q');
        return params;
      },
      { replace: true },
    );
  };
  const clearFilters = () => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    setSearchInput('');
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        params.delete('role');
        params.delete('q');
        return params;
      },
      { replace: true },
    );
  };
  const clearSearch = () => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    setSearchInput('');
    setParam('q', null);
  };

  const data = load.status === 'ready' ? load.data : null;
  const displayedRole = load.status === 'ready' ? load.role : role;
  const roleName = displayedRole ? roleLabel(displayedRole) : 'tech';
  const showingPreviousFilters =
    load.status === 'ready' &&
    (load.role !== role ||
      load.data.country !== country ||
      load.data.currency !== currency ||
      load.data.windowDays !== windowDays);
  // Only the title search changed: the title card says so; the page is not
  // "updating".
  const searchingTitles =
    load.status === 'ready' &&
    load.refreshing &&
    !showingPreviousFilters &&
    titleSearchKey(load.search) !== titleSearchKey(titleQuery);

  const hasEvidence = Boolean(data && data.disclosed > 0 && data.total > 0);
  const pageCurrency = data?.preview ? data.currency : currency;

  return (
    <div className="space-y-3">
      <JobsCommandRow
        className="jobs-salary-toolbar"
        title="Market & Salaries"
        hue="sky"
        headingLevel={2}
        status={
          load.status === 'ready' && load.refreshing && !searchingTitles ? (
            <span role="status" className="jobs-live" data-tone="warn">
              <RefreshCwIcon
                className="size-3 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
              {showingPreviousFilters
                ? 'Showing previous filter results while updating…'
                : 'Updating…'}
            </span>
          ) : data &&
            !data.preview &&
            !data.stale &&
            load.status === 'ready' &&
            !load.staleError ? (
            <JobsLiveDot />
          ) : null
        }
        subtitle={
          <>
            Yearly pay posted in {roleName} roles
            {data?.country || country ? (
              <>
                {' '}
                in <span className="font-semibold text-ink2">{data?.country || country}</span>
              </>
            ) : (
              ', every market'
            )}
            {data && relativeTime(data.generatedAt)
              ? ` · updated ${relativeTime(data.generatedAt)}`
              : ''}
          </>
        }
        stats={
          data && hasEvidence ? (
            <FoldedStatPills label="Salary summary" items={salaryStats(data)} max={1} />
          ) : null
        }
        views={views}
        actions={
          <>
            <WindowDropdown
              label="Window & currency"
              heading="History window"
              options={SALARY_WINDOWS}
              value={windowValue}
              shown={`${SALARY_WINDOWS.find((option) => option.value === windowValue)?.label ?? ''} · ${pageCurrency}`}
              onChange={(next) => setParam('window', next === DEFAULT_SALARY_WINDOW ? null : next)}
              width={240}
            >
              {(close) => (
                <>
                  <DropdownHeader title="Currency" />
                  <DropdownList ariaLabel="Salary currency">
                    {currencyOptions(data, currency).map((option) => (
                      <DropdownOption
                        key={option.code}
                        selected={option.code === pageCurrency}
                        label={option.code}
                        count={option.count}
                        countLabel="pay ranges"
                        disabled={Boolean(data?.preview) && option.code !== pageCurrency}
                        onSelect={() => {
                          if (option.code !== pageCurrency) setParam('currency', option.code);
                          close();
                        }}
                      />
                    ))}
                  </DropdownList>
                  {data?.preview ? (
                    <p className="px-3 pb-2.5 text-[length:var(--fs-xs,0.75rem)] text-ink3">
                      Preview data is USD only.
                    </p>
                  ) : null}
                </>
              )}
            </WindowDropdown>
            <MoreMenu hue="emerald" className="jobs-cmd-phone-icon">
              {(close) => (
                <>
                  <MenuLabel>Tools</MenuLabel>
                  <MenuItem
                    icon={ScaleIcon}
                    hue="amber"
                    label="Compare offers"
                    hint="Two or three offers, side by side"
                    close={close}
                    opensDialog
                    onClick={() => setOffersOpen(true)}
                  />
                  {data && hasEvidence ? (
                    <MenuItem
                      icon={BookOpenCheckIcon}
                      hue="teal"
                      label="How to read"
                      hint="Sources, sample sizes, confidence"
                      close={close}
                      opensDialog
                      onClick={() => setMethodOpen(true)}
                    />
                  ) : null}
                  <MenuItem
                    icon={SearchIcon}
                    hue="sky"
                    label={displayedRole ? `Find ${roleLabel(displayedRole)} jobs` : 'Find jobs'}
                    hint="Open roles in Find jobs"
                    to={jobSearchPath(displayedRole ? { role: displayedRole } : {})}
                    close={close}
                  />
                </>
              )}
            </MoreMenu>
          </>
        }
      >
        <div className="flex w-full min-w-0 flex-nowrap items-center gap-2 sm:w-auto">
          <SalaryRoleFilter value={role} onChange={changeRole} />
          <div className="relative min-w-[8rem] flex-1 sm:w-48 sm:flex-none">
            <SearchIcon
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
              aria-hidden
            />
            <input
              type="search"
              aria-label="Search job titles"
              value={searchInput}
              maxLength={TITLE_SEARCH_MAX_LENGTH}
              onChange={(event) => {
                const next = event.target.value;
                setSearchInput(next);
                if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
                searchDebounceRef.current = setTimeout(
                  () => setParam('q', next.trim() ? next : null),
                  TITLE_SEARCH_DEBOUNCE_MS,
                );
              }}
              placeholder="Search any title"
              className="h-8 w-full rounded-md border border-edge bg-panel pl-8 pr-3 text-[length:var(--fs-xs,0.75rem)] text-ink placeholder:text-ink3 focus:border-[var(--jh-line)] focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
            />
          </div>
        </div>
      </JobsCommandRow>

      <div className="space-y-3" {...marketViewPanelProps(viewPanel)}>
        {data?.preview ? (
          <NoteLine
            badge="Preview data"
            title="Live salary analytics aren’t connected here"
            details="These figures are a fixed sample of tech roles for development — not current market results. The currency is locked to USD."
          />
        ) : null}
        {load.status === 'ready' && load.staleError ? (
          <Notice
            compact
            badge="Not refreshed"
            badgeTone="warning"
            title="Showing the last results that loaded"
            description={showingPreviousFilters ? 'Figures use your previous filters.' : undefined}
            actions={
              <Button variant="ghost" size="xs" onClick={() => setReloadKey((key) => key + 1)}>
                <RefreshCwIcon className="size-3.5" aria-hidden />
                Retry
              </Button>
            }
          />
        ) : null}

        {load.status === 'loading' ? <SalaryLoadingState preparing={preparing} /> : null}
        {load.status === 'error' ? (
          <Notice
            badge="Unavailable"
            badgeTone="warning"
            title="Salary insights didn’t load"
            description="Your job search is unaffected. Try again in a moment."
            actions={
              <Button variant="ghost" size="sm" onClick={() => setReloadKey((key) => key + 1)}>
                <RefreshCwIcon className="size-3.5" aria-hidden />
                Try again
              </Button>
            }
          />
        ) : null}
        {data && !hasEvidence ? (
          <div className="jobs-card flex min-w-0 flex-col">
            <JobsEmptyState
              art="chart"
              title="Not enough salary evidence yet"
              hint={`We publish pay once enough ${roleName} postings disclose a range, so a handful of posts can’t skew the picture.`}
              actions={
                displayedRole ? (
                  <Button variant="ghost" size="sm" onClick={() => changeRole(null)}>
                    Show all tech roles
                  </Button>
                ) : (
                  <Link to={jobSearchPath({})} className="jobs-card__link">
                    Browse jobs
                  </Link>
                )
              }
            />
          </div>
        ) : null}
        {data && hasEvidence ? (
          <SalaryInsightsBody
            data={data}
            search={search}
            searching={searchingTitles}
            role={displayedRole}
            onClear={clearFilters}
            onClearSearch={clearSearch}
          />
        ) : null}
      </div>
      {offersOpen ? (
        <SideSheet
          title="Compare offers"
          subtitle="Two or three offers, side by side"
          icon={ScaleIcon}
          hue="amber"
          onClose={() => setOffersOpen(false)}
        >
          <div className="p-3 sm:p-4">
            <OfferComparison currency={pageCurrency} bare />
          </div>
        </SideSheet>
      ) : null}
      {methodOpen && data ? (
        <SalaryMethodology data={data} onClose={() => setMethodOpen(false)} />
      ) : null}
    </div>
  );
}
