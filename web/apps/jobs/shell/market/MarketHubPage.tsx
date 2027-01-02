import { lazy, Suspense, useId, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BanknoteIcon, CalculatorIcon, KanbanIcon, ScaleIcon, SparklesIcon } from 'lucide-react';
import { JobsSegmented, type JobsSegment } from '@jobs/design/components/JobsCommandRow';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { jobsAccountScope } from '@jobs/store/jobsAccountScope';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import {
  COMP_LEVEL_LABELS,
  COMP_REGION_LABELS,
  computeOfferComp,
  estimateBandPercentile,
  listStaticCompBands,
  STATIC_COMP_ROLES,
  STATIC_COMP_SNAPSHOT_LABEL,
  type CompLevel,
  type CompRegion,
} from '@jobs/lib/radar/staticCompBenchmarks';

const OfferComparison = lazy(() =>
  import('@jobs/shell/salaries/OfferComparison').then((m) => ({ default: m.OfferComparison })),
);

type LabView = 'calculator' | 'benchmarks' | 'offers';

const VIEWS: readonly (JobsSegment<LabView> & { to: string })[] = [
  {
    id: 'calculator',
    label: 'Offer calculator',
    icon: CalculatorIcon,
    hue: 'sky',
    to: JOBS_PATHS.market,
  },
  {
    id: 'benchmarks',
    label: 'Pay bands',
    icon: BanknoteIcon,
    hue: 'emerald',
    to: JOBS_PATHS.salaries,
  },
  {
    id: 'offers',
    label: 'Compare offers',
    icon: ScaleIcon,
    hue: 'violet',
    to: `${JOBS_PATHS.market}?view=offers`,
  },
];

function fmtMoney(amount: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

/**
 * Salaries & offers (`/jobs/market` & `/jobs/market/salaries`):
 * Interactive client-side Total Comp calculator paired with static quarterly
 * BLS/H-1B official reference bands — zero crawled market snapshots or DB load.
 */
export function MarketHubPage() {
  const runtime = useAppRuntime();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const baseId = useId();
  const activeId: LabView = pathname.startsWith(JOBS_PATHS.salaries)
    ? 'benchmarks'
    : searchParams.get('view') === 'offers'
      ? 'offers'
      : 'calculator';

  const [role, setRole] = useState('backend');
  const [level, setLevel] = useState<CompLevel>('senior');
  const [region, setRegion] = useState<CompRegion>('us_tier1');
  const [offersCurrency, setOffersCurrency] = useState<'USD' | 'EUR' | 'GBP' | 'CAD'>('USD');

  const [baseSalary, setBaseSalary] = useState(200_000);
  const [annualBonusPct, setAnnualBonusPct] = useState(10);
  const [signOnBonus, setSignOnBonus] = useState(25_000);
  const [equityTotal, setEquityTotal] = useState(160_000);
  const [equityVestYears, setEquityVestYears] = useState(4);
  const [benefitsAnnual, setBenefitsAnnual] = useState(6_000);
  const [ptoDays, setPtoDays] = useState(20);

  const breakdown = useMemo(
    () =>
      computeOfferComp({
        baseSalary,
        annualBonusPct,
        signOnBonus,
        equityTotal,
        equityVestYears,
        benefitsAnnual,
        ptoDays,
      }),
    [
      baseSalary,
      annualBonusPct,
      signOnBonus,
      equityTotal,
      equityVestYears,
      benefitsAnnual,
      ptoDays,
    ],
  );

  const regionBands = useMemo(() => listStaticCompBands(region), [region]);
  const selectedBand = useMemo(
    () => regionBands.find((b) => b.role === role && b.level === level) ?? regionBands[0],
    [regionBands, role, level],
  );
  const percentile = selectedBand
    ? estimateBandPercentile(breakdown.recurringTotalComp, selectedBand)
    : 50;
  const currency = selectedBand?.currency ?? 'USD';

  return (
    <div className="flex w-full flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-[1_1_20rem]">
          <h2 className="heading-title text-ink">Salaries &amp; offers</h2>
          <p className="text-xs text-ink3">
            {STATIC_COMP_SNAPSHOT_LABEL} · Saved offers sync to your account when signed in
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <JobsSegmented
            label="Salaries & offers views"
            className="max-w-full overflow-x-auto [scrollbar-width:none]"
            value={activeId}
            options={VIEWS}
            idPrefix={baseId}
            size="sm"
            onChange={(id) => {
              const next = VIEWS.find((v) => v.id === id);
              if (next && id !== activeId) void navigate(next.to);
            }}
          />
          <button
            tabIndex={0}
            type="button"
            onClick={() => openJobsTool('offer-modeler')}
            className="jobs-btn-hue inline-flex items-center gap-1.5 text-[12px]"
          >
            <SparklesIcon className="size-3.5" aria-hidden />
            4-Yr Equity Modeler
          </button>
          <Link
            to={`${JOBS_PATHS.pipeline}?stage=offer`}
            className="jobs-btn-soft inline-flex items-center gap-1.5 text-xs"
          >
            <KanbanIcon className="size-3.5" aria-hidden />
            Tracked offers
          </Link>
        </div>
      </header>

      {activeId === 'calculator' ? (
        <div
          id={`${baseId}-panel-calculator`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-calculator`}
          className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
        >
          <section
            aria-label="Offer inputs"
            className="grid gap-3 rounded-2xl border border-edge bg-panel p-5"
          >
            <h2 className="text-sm font-semibold text-ink">Offer components</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium text-ink2">
                Base salary ({currency})
                <input
                  id="offer-base-salary"
                  name="baseSalary"
                  type="number"
                  min={0}
                  step={5000}
                  value={baseSalary}
                  onChange={(e) => setBaseSalary(Number(e.target.value) || 0)}
                  className="rounded-xl border border-edge bg-bg px-3 py-2 text-sm tabular-nums text-ink"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-ink2">
                Target annual bonus (%)
                <input
                  id="offer-annual-bonus-pct"
                  name="annualBonusPct"
                  type="number"
                  min={0}
                  max={200}
                  value={annualBonusPct}
                  onChange={(e) => setAnnualBonusPct(Number(e.target.value) || 0)}
                  className="rounded-xl border border-edge bg-bg px-3 py-2 text-sm tabular-nums text-ink"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-ink2">
                Total equity grant ({currency})
                <input
                  id="offer-equity-total"
                  name="equityTotal"
                  type="number"
                  min={0}
                  step={10000}
                  value={equityTotal}
                  onChange={(e) => setEquityTotal(Number(e.target.value) || 0)}
                  className="rounded-xl border border-edge bg-bg px-3 py-2 text-sm tabular-nums text-ink"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-ink2">
                Vesting schedule (years)
                <input
                  id="offer-equity-vest-years"
                  name="equityVestYears"
                  type="number"
                  min={1}
                  max={10}
                  value={equityVestYears}
                  onChange={(e) => setEquityVestYears(Math.max(1, Number(e.target.value) || 4))}
                  className="rounded-xl border border-edge bg-bg px-3 py-2 text-sm tabular-nums text-ink"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-ink2">
                Year-1 sign-on bonus ({currency})
                <input
                  id="offer-sign-on-bonus"
                  name="signOnBonus"
                  type="number"
                  min={0}
                  step={5000}
                  value={signOnBonus}
                  onChange={(e) => setSignOnBonus(Number(e.target.value) || 0)}
                  className="rounded-xl border border-edge bg-bg px-3 py-2 text-sm tabular-nums text-ink"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-ink2">
                Annual benefits / 401(k) match ({currency})
                <input
                  id="offer-benefits-annual"
                  name="benefitsAnnual"
                  type="number"
                  min={0}
                  step={1000}
                  value={benefitsAnnual}
                  onChange={(e) => setBenefitsAnnual(Number(e.target.value) || 0)}
                  className="rounded-xl border border-edge bg-bg px-3 py-2 text-sm tabular-nums text-ink"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-ink2 sm:max-w-[calc(50%-0.375rem)] sm:col-span-2">
                Paid time off (days / year)
                <input
                  id="offer-pto-days"
                  name="ptoDays"
                  type="number"
                  min={0}
                  max={60}
                  value={ptoDays}
                  onChange={(e) => setPtoDays(Number(e.target.value) || 0)}
                  className="rounded-xl border border-edge bg-bg px-3 py-2 text-sm tabular-nums text-ink"
                />
              </label>
            </div>
          </section>

          <section
            aria-label="Total comp summary"
            className="flex flex-col gap-4 rounded-2xl border border-edge bg-panel p-5"
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-edge bg-bg p-3.5">
                <p className="text-[12px] font-medium text-ink3">Year-1 Total Comp</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-ink">
                  {fmtMoney(breakdown.year1TotalComp, currency)}
                </p>
              </div>
              <div className="rounded-xl border border-edge bg-bg p-3.5">
                <p className="text-[12px] font-medium text-ink3">Recurring Annual</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-accent">
                  {fmtMoney(breakdown.recurringTotalComp, currency)}
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div className="flex justify-between rounded-lg bg-panel2 px-3 py-2">
                <dt className="text-ink3">Annual bonus</dt>
                <dd className="font-semibold tabular-nums text-ink">
                  {fmtMoney(breakdown.annualBonus, currency)}
                </dd>
              </div>
              <div className="flex justify-between rounded-lg bg-panel2 px-3 py-2">
                <dt className="text-ink3">Annual equity</dt>
                <dd className="font-semibold tabular-nums text-ink">
                  {fmtMoney(breakdown.annualEquity, currency)}
                </dd>
              </div>
              <div className="flex justify-between rounded-lg bg-panel2 px-3 py-2">
                <dt className="text-ink3">Effective hourly</dt>
                <dd className="font-semibold tabular-nums text-ink">
                  {fmtMoney(breakdown.effectiveHourly, currency)}/hr
                </dd>
              </div>
              <div className="flex justify-between rounded-lg bg-panel2 px-3 py-2">
                <dt className="text-ink3">Band percentile</dt>
                <dd className="font-semibold tabular-nums text-accent">~P{percentile}</dd>
              </div>
            </dl>

            <div className="space-y-2 rounded-xl border border-edge bg-bg p-3.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <SparklesIcon className="size-3.5 text-accent" aria-hidden />
                Compare against static reference band
              </p>
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.4fr)]">
                <select
                  id="market-benchmark-role"
                  name="benchmarkRole"
                  aria-label="Role category"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="rounded-lg border border-edge bg-panel px-2 py-1.5 text-xs text-ink"
                >
                  {STATIC_COMP_ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <select
                  id="market-benchmark-level"
                  name="benchmarkLevel"
                  aria-label="Seniority level"
                  value={level}
                  onChange={(e) => setLevel(e.target.value as CompLevel)}
                  className="rounded-lg border border-edge bg-panel px-2 py-1.5 text-xs text-ink"
                >
                  {(Object.keys(COMP_LEVEL_LABELS) as CompLevel[]).map((l) => (
                    <option key={l} value={l}>
                      {COMP_LEVEL_LABELS[l]}
                    </option>
                  ))}
                </select>
                <select
                  id="market-benchmark-region"
                  name="benchmarkRegion"
                  aria-label="Market region"
                  value={region}
                  onChange={(e) => setRegion(e.target.value as CompRegion)}
                  className="rounded-lg border border-edge bg-panel px-2 py-1.5 text-xs text-ink"
                >
                  {(Object.keys(COMP_REGION_LABELS) as CompRegion[]).map((reg) => (
                    <option key={reg} value={reg}>
                      {COMP_REGION_LABELS[reg]}
                    </option>
                  ))}
                </select>
              </div>
              {selectedBand ? (
                <div className="grid grid-cols-4 gap-2 pt-1 text-center text-[12px]">
                  {(['p25', 'p50', 'p75', 'p90'] as const).map((k) => (
                    <div key={k} className="rounded-lg bg-panel2 px-2 py-1.5">
                      <span className="uppercase text-ink3">{k}</span>
                      <p className="font-semibold tabular-nums text-ink">
                        {fmtMoney(selectedBand[k], selectedBand.currency)}
                      </p>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </section>
        </div>
      ) : activeId === 'offers' ? (
        <section
          id={`${baseId}-panel-offers`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-offers`}
          className="flex flex-col gap-3 rounded-2xl border border-edge bg-panel p-5"
        >
          <div className="flex flex-wrap items-center justify-end gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-ink2">
              <span>Currency</span>
              <select
                aria-label="Offer comparison currency"
                value={offersCurrency}
                onChange={(e) => setOffersCurrency(e.target.value as 'USD' | 'EUR' | 'GBP' | 'CAD')}
                className="rounded-lg border border-edge bg-bg px-2 py-1 text-xs font-medium text-ink"
              >
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="CAD">CAD</option>
              </select>
            </label>
          </div>
          <Suspense fallback={<p className="text-xs text-ink3">Loading offer comparison…</p>}>
            <OfferComparison key={jobsAccountScope(runtime)} currency={offersCurrency} bare />
          </Suspense>
        </section>
      ) : (
        <section
          id={`${baseId}-panel-benchmarks`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-benchmarks`}
          className="flex flex-col gap-3 rounded-2xl border border-edge bg-panel p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink">
              Total compensation reference bands ({COMP_REGION_LABELS[region]})
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {(Object.keys(COMP_REGION_LABELS) as CompRegion[]).map((reg) => (
                <button
                  tabIndex={0}
                  key={reg}
                  type="button"
                  onClick={() => setRegion(reg)}
                  className={
                    region === reg
                      ? 'rounded-full border border-accent bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent'
                      : 'rounded-full border border-edge bg-bg px-2.5 py-1 text-xs text-ink2 hover:text-ink'
                  }
                >
                  {COMP_REGION_LABELS[reg]}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-edge">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-panel2 text-[12px] uppercase tracking-wide text-ink3">
                <tr>
                  <th className="px-3 py-2">Role</th>
                  <th className="px-3 py-2">Level</th>
                  <th className="px-3 py-2 text-right">P25</th>
                  <th className="px-3 py-2 text-right">Median (P50)</th>
                  <th className="px-3 py-2 text-right">P75</th>
                  <th className="px-3 py-2 text-right">P90</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {regionBands.map((band) => (
                  <tr key={`${band.role}-${band.level}`} className="hover:bg-panel2/50">
                    <td className="px-3 py-2 font-medium text-ink">{band.roleLabel}</td>
                    <td className="px-3 py-2 text-ink2">{COMP_LEVEL_LABELS[band.level]}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-ink2">
                      {fmtMoney(band.p25, band.currency)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink">
                      {fmtMoney(band.p50, band.currency)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-ink2">
                      {fmtMoney(band.p75, band.currency)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-accent">
                      {fmtMoney(band.p90, band.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
