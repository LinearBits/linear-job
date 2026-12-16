import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  BookOpenCheck,
  Building2,
  Eye,
  RefreshCw,
  Scale,
  Search,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { Notice, Skeleton } from '@linearbits/design/components';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useVisibleRevalidation } from '@jobs/shell/market/useVisibleRevalidation';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { Button } from '@linearbits/shared/ui/formControls';
import { relativeTime } from '@linearbits/shared/ui';
import { JOBS_COUNTRY } from '@jobs/hooks/useJobsNavigation';
import {
  MarketCard,
  NoteLine,
  WindowDropdown,
  marketViewPanelProps,
  type MarketViewPanel,
} from '@jobs/shell/market/marketUi';
import { JobsCommandRow, JobsLiveDot, type JobsStat } from '@jobs/design/components/JobsCommandRow';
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
  titleMatchesSearch,
  titleSearchKey,
  type SalaryComparisonRow,
  type SalaryInsightsResponse,
} from './salaryInsightsApi';
import { SalaryRoleFilter } from './SalaryRoleFilter';
import { SalaryHighlights } from './SalaryHighlights';
import { SalaryMethodology } from './SalaryMethodology';
import { OfferComparison } from './OfferComparison';
import { parsePayTarget, SalaryBandCard } from './SalaryBandCard';
import {
  ComparisonRows,
  dimensionRows,
  DistributionChart,
  formatAmount,
  formatChange,
  formatRange,
  formatSalary,
  hasAmount,
  HistoryChart,
  TitleExplorer,
} from './components/SalaryInsightsCharts';

const WINDOWS = [
  { value: '30', label: '30 days' },
  { value: '180', label: '6 months' },
  { value: '365', label: '1 year' },
] as const;
type WindowValue = (typeof WINDOWS)[number]['value'];
const DEFAULT_WINDOW: WindowValue = '180';
/** Pause after the last keystroke before a title search goes to the server. */
const TITLE_SEARCH_DEBOUNCE_MS = 300;
/** The server's limit on a title search. */
const TITLE_SEARCH_MAX_LENGTH = 120;
/** How long after older figures arrive to look once for the newer ones. */
const STALE_RECHECK_MS = 20_000;

function readWindow(raw: string | null): WindowValue {
  return WINDOWS.find((option) => option.value === raw)?.value ?? DEFAULT_WINDOW;
}

/**
 * The currencies this market actually has pay in (with range counts), plus
 * the selected one; the full list only before the server says what exists.
 */
function currencyOptions(
  data: SalaryInsightsResponse | null,
  selected: string,
): { code: string; count: number | null }[] {
  const present = data?.currencies?.filter((entry) => entry.code && entry.count > 0) ?? [];
  if (present.length === 0) {
    return SALARY_CURRENCIES.map((code) => ({ code, count: null }));
  }
  const options = present.map((entry) => ({
    code: entry.code,
    count: entry.count as number | null,
  }));
  if (!options.some((option) => option.code === selected)) {
    options.unshift({ code: selected, count: 0 });
  }
  return options;
}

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

function LoadingState({ preparing }: { preparing: boolean }) {
  return (
    <div className="space-y-2">
      <div
        className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]"
        role="status"
        aria-label={preparing ? 'Preparing salary figures' : 'Loading salary insights'}
      >
        <Skeleton className="h-80 rounded-xl" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
      {preparing ? (
        <p
          className="text-center text-[length:var(--fs-sm,0.8125rem)] text-ink3"
          aria-live="polite"
        >
          Preparing pay figures for this market. The first look can take a few seconds.
        </p>
      ) : null}
    </div>
  );
}

function sampleSizeOf(data: SalaryInsightsResponse): number {
  return data.sampleSize ?? data.distribution.reduce((sum, bin) => sum + bin.count, 0);
}

/** The KPI strip as quiet command-row stat pills. */
function salaryStats(data: SalaryInsightsResponse): JobsStat[] {
  const windowLabel =
    WINDOWS.find((option) => Number(option.value) === data.windowDays)?.label ??
    `${data.windowDays} days`;
  const stats: JobsStat[] = [
    {
      id: 'median',
      label: 'median',
      value: formatAmount(data.median, data.currency),
      hue: 'emerald',
      icon: Wallet,
      title: `${sampleSizeOf(data).toLocaleString()} complete ${sampleSizeOf(data) === 1 ? 'range' : 'ranges'}`,
    },
    {
      id: 'middle',
      label: 'middle 50%',
      value: formatRange(data.p25, data.p75, data.currency),
      hue: 'teal',
      icon: ArrowLeftRight,
      title:
        hasAmount(data.p10) && hasAmount(data.p90)
          ? `P10 ${formatSalary(data.p10, data.currency)} · P90 ${formatSalary(data.p90, data.currency)}`
          : 'The realistic band: P25 to P75',
    },
  ];
  if (typeof data.changePercent90d === 'number') {
    stats.push({
      id: 'change',
      label: '90-day change',
      value: formatChange(data.changePercent90d),
      hue: data.changePercent90d >= 0 ? 'violet' : 'rose',
      icon: TrendingUp,
      title: 'Median now vs. 90 days ago, comparable posts',
    });
  } else {
    stats.push({
      id: 'employers',
      label: 'employers',
      value: (data.companyCount ?? 0).toLocaleString(),
      hue: 'violet',
      icon: Building2,
      title: `Companies behind these ranges, last ${windowLabel}`,
    });
  }
  stats.push({
    id: 'disclosed',
    label: 'disclose pay',
    value: `${data.coverage.toFixed(0)}%`,
    hue: 'sky',
    icon: Eye,
    title: `${data.disclosed.toLocaleString()} of ${data.total.toLocaleString()} tracked postings list a ${data.currency} range`,
  });
  return stats;
}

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
  const [load, setLoad] = useState<Load>({ status: 'loading' });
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
  const markRead = useVisibleRevalidation(
    10 * 60_000,
    () => setReloadKey((key) => key + 1),
    load.status !== 'ready' || !load.data.preview,
  );

  const titleQuery = search.trim();
  useEffect(() => {
    const controller = new AbortController();
    markRead();
    setPreparing(false);
    setLoad((current) =>
      current.status === 'ready'
        ? { ...current, refreshing: true, staleError: false }
        : { status: 'loading' },
    );
    getSalaryInsights({
      country,
      currency,
      windowDays,
      role,
      titleQuery,
      onPreparing: () => {
        if (!controller.signal.aborted) setPreparing(true);
      },
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        setPreparing(false);
        setLoad((current) => {
          if (data) {
            return {
              status: 'ready',
              data,
              role,
              search: titleQuery,
              refreshing: false,
              staleError: false,
            };
          }
          return current.status === 'ready'
            ? { ...current, refreshing: false, staleError: true }
            : { status: 'error' };
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setPreparing(false);
        setLoad((current) =>
          current.status === 'ready'
            ? { ...current, refreshing: false, staleError: true }
            : { status: 'error' },
        );
      });
    return () => controller.abort();
  }, [country, currency, markRead, reloadKey, role, titleQuery, windowDays]);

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
              <RefreshCw className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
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
          // One short line: what the figures are and where from. The coverage
          // count lives on the "disclose pay" pill, so it doesn't push this off
          // the row.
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
            // One pill keeps the title search and window on the title row.
            <FoldedStatPills label="Salary summary" items={salaryStats(data)} max={1} />
          ) : null
        }
        views={views}
        actions={
          <>
            <WindowDropdown
              label="Window & currency"
              heading="History window"
              options={WINDOWS}
              value={windowValue}
              shown={`${WINDOWS.find((option) => option.value === windowValue)?.label ?? ''} · ${pageCurrency}`}
              onChange={(next) => setParam('window', next === DEFAULT_WINDOW ? null : next)}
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
                    icon={Scale}
                    hue="amber"
                    label="Compare offers"
                    hint="Two or three offers, side by side"
                    close={close}
                    opensDialog
                    onClick={() => setOffersOpen(true)}
                  />
                  {data && hasEvidence ? (
                    <MenuItem
                      icon={BookOpenCheck}
                      hue="teal"
                      label="How to read"
                      hint="Sources, sample sizes, confidence"
                      close={close}
                      opensDialog
                      onClick={() => setMethodOpen(true)}
                    />
                  ) : null}
                  <MenuItem
                    icon={Search}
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
            <Search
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
                <RefreshCw className="size-3.5" aria-hidden />
                Retry
              </Button>
            }
          />
        ) : null}

        {load.status === 'loading' ? <LoadingState preparing={preparing} /> : null}
        {load.status === 'error' ? (
          <Notice
            badge="Unavailable"
            badgeTone="warning"
            title="Salary insights didn’t load"
            description="Your job search is unaffected. Try again in a moment."
            actions={
              <Button variant="ghost" size="sm" onClick={() => setReloadKey((key) => key + 1)}>
                <RefreshCw className="size-3.5" aria-hidden />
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
          icon={Scale}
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

const WORK_MODE_ORDER = ['remote', 'hybrid', 'on-site'] as const;
const SENIORITY_ORDER = [
  'intern',
  'entry',
  'junior',
  'mid',
  'senior',
  'staff',
  'lead',
  'principal',
  'manager',
  'director',
  'executive',
] as const;

function SalaryInsightsBody({
  data,
  search,
  searching,
  role,
  onClear,
  onClearSearch,
}: {
  data: SalaryInsightsResponse;
  search: string;
  /** A new title search is on its way; `data.titles` still answer the last one. */
  searching: boolean;
  role: RoleCategory | null;
  onClear: () => void;
  onClearSearch: () => void;
}) {
  const { prefs, update } = useJobsUiPrefs();
  const saved = prefs.payTarget;
  const savedFor = (code: string) => (saved && saved.currency === code ? String(saved.amount) : '');
  const [targetComp, setTargetComp] = useState(() => savedFor(data.currency));
  // A new currency starts from the target saved in it (or an empty field).
  const [targetCurrency, setTargetCurrency] = useState(data.currency);
  if (targetCurrency !== data.currency) {
    setTargetCurrency(data.currency);
    setTargetComp(savedFor(data.currency));
  }
  const changeTarget = (value: string) => {
    setTargetComp(value);
    const amount = parsePayTarget(value);
    update((prev) => ({
      ...prev,
      payTarget: amount !== null ? { amount, currency: data.currency } : null,
    }));
  };
  const savedElsewhere =
    saved && saved.currency !== data.currency
      ? `${formatSalary(saved.amount, saved.currency)} ${saved.currency}`
      : null;
  const query = titleSearchKey(search);
  // The server searched every title; while a newer search is on its way the
  // last answer narrows at once to rows that still match.
  const visibleTitles: SalaryComparisonRow[] = data.titles.filter((row) =>
    titleMatchesSearch(row, query),
  );
  const windowLabel =
    WINDOWS.find((option) => Number(option.value) === data.windowDays)?.label ??
    `${data.windowDays} days`;
  const sampleSize = sampleSizeOf(data);
  const historyPoints = data.history.filter(
    (point) => hasAmount(point.p25) && hasAmount(point.median) && hasAmount(point.p75),
  );
  const hasHistory = historyPoints.length >= 2;
  // Titles stay on screen whenever a search or role filter could change them;
  // with no title over the bar and nothing filtered, they join the one note.
  const showTitles = data.titles.length > 0 || Boolean(search.trim()) || Boolean(role);
  const workModes = dimensionRows(data.workModes, WORK_MODE_ORDER);
  const seniority = dimensionRows(data.seniority, SENIORITY_ORDER);
  const thin = [
    showTitles ? null : 'pay per job title',
    hasHistory ? null : 'the trend over time',
  ].filter((item): item is string => item !== null);
  const rules = data.methodology;

  return (
    <div className="min-w-0 space-y-3">
      {/* Wide screens: the title table beside your pay, then three short
          cards in a row, then seniority flowed into columns across the width,
          so no card stands next to a much taller one. */}
      {showTitles ? (
        <div className="grid min-w-0 items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
          <MarketCard
            title="What each job title pays"
            caption="Yearly middle 50% by posted title: best-supported first, then highest median."
          >
            <TitleExplorer
              data={data}
              titles={visibleTitles}
              search={search}
              searching={searching}
              role={role}
              onClear={onClear}
              onClearSearch={onClearSearch}
            />
          </MarketCard>
          <SalaryBandCard
            data={data}
            role={role}
            sampleSize={sampleSize}
            targetComp={targetComp}
            onTargetComp={changeTarget}
            savedElsewhere={savedElsewhere}
          />
        </div>
      ) : null}

      <div className="grid min-w-0 items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
        {showTitles ? null : (
          <SalaryBandCard
            data={data}
            role={role}
            sampleSize={sampleSize}
            targetComp={targetComp}
            onTargetComp={changeTarget}
            savedElsewhere={savedElsewhere}
          />
        )}
        <MarketCard
          title="How pay is distributed"
          caption={`Share of ${sampleSize.toLocaleString()} complete ranges per pay bracket${data.excludedCount ? `; ${data.excludedCount.toLocaleString()} outliers left out` : ''}.`}
        >
          <DistributionChart bins={data.distribution} currency={data.currency} />
        </MarketCard>
        <MarketCard title="By work mode" caption="Yearly median and middle 50%.">
          <ComparisonRows rows={workModes} data={data} />
        </MarketCard>
        <SalaryHighlights data={data} titles={visibleTitles} />
        <MarketCard
          title="By seniority"
          caption="How yearly pay grows with scope."
          className="md:col-span-2 xl:col-span-3"
        >
          <ComparisonRows rows={seniority} data={data} columns />
        </MarketCard>
        {hasHistory ? (
          <MarketCard
            title="How the range is moving"
            caption={`Median and middle 50% over ${windowLabel}.`}
            className="md:col-span-2 xl:col-span-3"
          >
            <HistoryChart points={data.history} currency={data.currency} />
          </MarketCard>
        ) : null}
      </div>

      {thin.length > 0 ? (
        <NoteLine
          tone="neutral"
          title={`Not enough data yet for ${thin.join(' or ')}`}
          details={`A title needs ${rules?.minimumSampleSize ?? 5} ranges from ${rules?.minimumCompanyCount ?? 2}+ companies; a trend needs two snapshots. Everything above already uses every complete range.`}
        />
      ) : null}
    </div>
  );
}
