import { useState } from 'react';
import {
  BanknoteIcon,
  CalendarCheck2Icon,
  Loader2Icon,
  MicIcon,
  ScrollTextIcon,
  UsersIcon,
} from 'lucide-react';
import {
  getInterviewDossier,
  getMockInterviewAnalytics,
  getNetworkWarmPaths,
  getWorkSearchCompliance,
  modelFourYearOffer,
  type InterviewDossier,
  type MockInterviewAnalytics,
  type OfferModelResponse,
  type WarmPathsResponse,
  type WorkSearchComplianceReport,
} from '@jobs/shell/jobs/data/elasticFeaturesApi';
import type { JobsToolContext } from './jobsToolTypes';

export function InterviewDossierAndMocksPanel({
  context,
}: {
  readonly context?: JobsToolContext | undefined;
}) {
  const [appId, setAppId] = useState(context?.applicationId ?? '');
  const [busy, setBusy] = useState<'dossier' | 'mocks' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dossier, setDossier] = useState<InterviewDossier | null>(null);
  const [mocks, setMocks] = useState<MockInterviewAnalytics | null>(null);

  const loadDossier = async () => {
    setBusy('dossier');
    setError(null);
    const res = await getInterviewDossier(appId.trim());
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDossier(res.data);
  };

  const loadMocks = async () => {
    setBusy('mocks');
    setError(null);
    const res = await getMockInterviewAnalytics();
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMocks(res.data);
  };

  return (
    <div className="grid gap-3.5">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-[12px] font-medium text-ink2">
          Application ID (for Interview Day Dossier)
          <input
            type="text"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            placeholder="Tracked application UUID"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void loadDossier()}
          disabled={busy !== null || !appId.trim()}
          className="jobs-btn-hue h-9"
        >
          {busy === 'dossier' ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <CalendarCheck2Icon className="size-3.5" />
          )}
          Build Dossier
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void loadMocks()}
          disabled={busy !== null}
          className="jobs-btn-soft h-9"
        >
          {busy === 'mocks' ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <MicIcon className="size-3.5" />
          )}
          Mock Mastery Analytics
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {dossier ? (
        <section className="grid gap-2 rounded-lg border border-edge bg-surface-100 p-3.5 text-[12px]">
          <p className="text-sm font-semibold text-ink">
            {dossier.application.jobTitle} · {dossier.application.jobCompany} (Readiness{' '}
            {dossier.prepReadinessScore}%)
          </p>
          <p className="text-ink2">{dossier.checklistSummary}</p>
          <ul className="grid gap-1">
            {dossier.questionsToAsk.map((q, idx) => (
              <li
                key={idx}
                className="rounded-md border border-edge bg-panel px-2.5 py-1.5 text-ink"
              >
                {q}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {mocks ? (
        <section className="grid gap-2 rounded-lg border border-edge bg-surface-100 p-3.5 text-[12px]">
          <p className="text-sm font-semibold text-ink">
            Mock Mastery: Avg {mocks.averageScore}/100 · Best {mocks.bestScore}/100 · Delta{' '}
            {mocks.scoreDeltaRecent >= 0 ? `+${mocks.scoreDeltaRecent}` : mocks.scoreDeltaRecent}
          </p>
          <p className="text-ink2">{mocks.recommendedDrill}</p>
        </section>
      ) : null}
    </div>
  );
}

export function NetworkWarmPathsPanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<WarmPathsResponse | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const res = await getNetworkWarmPaths();
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  };

  return (
    <div className="grid gap-3">
      <div>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void load()}
          disabled={busy}
          className="jobs-btn-hue"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <UsersIcon className="size-3.5" />
          )}
          Match Warm Referral Paths
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {data ? (
        <div className="grid gap-2 text-[12px]">
          <p className="text-ink2">
            Warm path coverage: <strong className="text-ink">{data.coveragePct}%</strong> (
            {data.coveredApplications}/{data.activeApplications} active applications)
          </p>
          {data.opportunities.length === 0 ? (
            <p className="text-ink2">
              Add contacts at your target companies in Network CRM to unlock warm referral paths.
            </p>
          ) : (
            data.opportunities.map((op) => (
              <article
                key={op.applicationId}
                className="grid gap-1 rounded-md border border-edge bg-panel p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-ink">
                    {op.jobTitle} · {op.jobCompany}
                  </strong>
                  <span className="rounded-full border border-edge px-2 py-0.5 text-ink2">
                    {op.warmthTier} ({op.warmthScore}/100)
                  </span>
                </div>
                <p className="text-ink2">
                  Best contact: <strong className="text-ink">{op.bestContact.fullName}</strong> (
                  {op.bestContact.relationship})
                </p>
                <p className="text-ink">{op.suggestedPitch}</p>
              </article>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

export function OfferModelerPanel() {
  const [companyName, setCompanyName] = useState('Acme Corp');
  const [roleTitle, setRoleTitle] = useState('Staff Engineer');
  const [baseSalary, setBaseSalary] = useState(210000);
  const [annualBonusPct, setAnnualBonusPct] = useState(15);
  const [signOnBonus, setSignOnBonus] = useState(25000);
  const [equityTotal, setEquityTotal] = useState(320000);
  const [vestingPreset, setVestingPreset] = useState<'standard' | 'frontloaded' | 'amazon'>(
    'standard',
  );
  const [cityHub, setCityHub] = useState('chicago');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<OfferModelResponse | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    const res = await modelFourYearOffer({
      companyName,
      roleTitle,
      baseSalary,
      annualBonusPct,
      signOnBonus,
      equityTotal,
      vestingPreset,
      cityHub,
      ptoDays: 20,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  };

  return (
    <div className="grid gap-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Company
          <input
            type="text"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Base salary
          <input
            type="number"
            value={baseSalary}
            onChange={(e) => setBaseSalary(Number(e.target.value))}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          4-yr equity grant
          <input
            type="number"
            value={equityTotal}
            onChange={(e) => setEquityTotal(Number(e.target.value))}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Bonus %
          <input
            type="number"
            value={annualBonusPct}
            onChange={(e) => setAnnualBonusPct(Number(e.target.value))}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Sign-on
          <input
            type="number"
            value={signOnBonus}
            onChange={(e) => setSignOnBonus(Number(e.target.value))}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Role
          <input
            type="text"
            value={roleTitle}
            onChange={(e) => setRoleTitle(e.target.value)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-2.5">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Vesting curve
          <select
            value={vestingPreset}
            onChange={(e) => setVestingPreset(e.target.value as typeof vestingPreset)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            <option value="standard">Standard (25/25/25/25)</option>
            <option value="frontloaded">Front-loaded (33/33/22/12)</option>
            <option value="amazon">Back-loaded (5/15/40/40)</option>
          </select>
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          City COL &amp; tax hub
          <select
            value={cityHub}
            onChange={(e) => setCityHub(e.target.value)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            <option value="sf">San Francisco</option>
            <option value="nyc">New York City</option>
            <option value="seattle">Seattle</option>
            <option value="chicago">Chicago</option>
            <option value="austin">Austin</option>
            <option value="remote_us">US Remote Baseline</option>
            <option value="london">London</option>
          </select>
        </label>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void run()}
          disabled={busy}
          className="jobs-btn-hue h-9"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <BanknoteIcon className="size-3.5" />
          )}
          Model 4-Year Total Comp
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {data ? (
        <section className="grid gap-2.5 rounded-lg border border-edge bg-surface-100 p-3 text-[12px]">
          <p className="text-sm font-semibold text-ink">
            Avg Gross ${data.annualAvgGross.toLocaleString()}/yr · Est. Net $
            {data.annualAvgNet.toLocaleString()}/yr · COL-Adjusted $
            {data.colAdjustedAnnual.toLocaleString()}/yr (${data.effectiveHourly}/hr)
          </p>
          <div className="grid gap-1.5 sm:grid-cols-4">
            {data.years.map((y) => (
              <div key={y.year} className="rounded-md border border-edge bg-panel p-2">
                <p className="font-semibold text-ink">
                  Year {y.year} ({y.vestPct}%)
                </p>
                <p className="text-ink2">Gross ${y.grossTotal.toLocaleString()}</p>
                <p className="text-ink3">Net ${y.estimatedNet.toLocaleString()}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {data.equityScenarios.map((sc) => (
              <div
                key={sc.label}
                className="flex items-center justify-between rounded-md border border-edge bg-panel px-2.5 py-1.5"
              >
                <span className="text-ink2">{sc.label}</span>
                <strong className="tabular-nums text-ink">
                  ${sc.annualAverageComp.toLocaleString()}/yr
                </strong>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function WorkSearchCompliancePanel() {
  const [state, setState] = useState('IL');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<WorkSearchComplianceReport | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    const res = await getWorkSearchCompliance(state, 8);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setReport(res.data);
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          US State
          <select
            value={state}
            onChange={(e) => setState(e.target.value)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            {['IL', 'CA', 'NY', 'TX', 'FL', 'WA', 'MA', 'CO', 'OR', 'AZ', 'PA', 'OH', 'GA'].map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ),
            )}
          </select>
        </label>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void run()}
          disabled={busy}
          className="jobs-btn-hue h-9"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <ScrollTextIcon className="size-3.5" />
          )}
          Audit Past 8 Weeks
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {report ? (
        <div className="grid gap-2 text-[12px]">
          <p className="font-semibold text-ink">
            {report.stateCode} ({report.requiredPerWeek}/wk required): {report.compliantWeeks}/
            {report.weeksAudited} weeks compliant ({report.compliancePct}%)
          </p>
          <ul className="grid gap-1.5">
            {report.weeks.slice(0, 4).map((w) => (
              <li
                key={w.weekStart}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-edge bg-panel px-3 py-2"
              >
                <span className="font-medium text-ink">
                  {w.weekStart} → {w.weekEnd}
                </span>
                <span className="text-ink2">
                  {w.totalActivities}/{w.requiredActivities} activities ({w.status})
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
