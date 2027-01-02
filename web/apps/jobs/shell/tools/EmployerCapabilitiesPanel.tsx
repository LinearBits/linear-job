import { useState } from 'react';
import { BriefcaseIcon, CpuIcon, Loader2Icon } from 'lucide-react';
import {
  getEmployerHiringInsights,
  getJobsCapabilities,
  type CapabilitiesResponse,
  type EmployerHiringInsightsReport,
} from '@jobs/shell/jobs/data/elasticFeaturesApi';
import type { JobsToolContext } from './jobsToolTypes';

export function EmployerInsightsPanel({
  context,
}: {
  readonly context?: JobsToolContext | undefined;
}) {
  const [orgId, setOrgId] = useState(context?.orgId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<EmployerHiringInsightsReport | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const res = await getEmployerHiringInsights(orgId.trim());
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-[12px] font-medium text-ink2">
          Employer organization UUID
          <input
            type="text"
            value={orgId}
            onChange={(e) => setOrgId(e.target.value)}
            placeholder="Organization UUID from Hiring Studio"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void load()}
          disabled={busy || !orgId.trim()}
          className="jobs-btn-hue h-9"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <BriefcaseIcon className="size-3.5" />
          )}
          Load Hiring Insights
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {data ? (
        <div className="grid gap-2.5 text-[12px]">
          <p className="font-semibold text-ink">
            {data.openPostings} open role(s) · {data.activeApplicants} active candidate(s) ·{' '}
            {data.slaBreachCount} SLA breach(es)
          </p>
          <ul className="grid gap-1">
            {data.recommendations.map((rec, i) => (
              <li
                key={i}
                className="rounded-md border border-edge bg-panel px-2.5 py-1.5 text-ink2"
              >
                {rec}
              </li>
            ))}
          </ul>
          {data.calibration.length > 0 ? (
            <div className="grid gap-1.5">
              <p className="font-semibold text-ink">Scorecard Calibration</p>
              {data.calibration.map((c) => (
                <div
                  key={c.submissionId}
                  className="flex items-center justify-between gap-2 rounded-md border border-edge bg-panel px-2.5 py-1.5"
                >
                  <span className="text-ink">
                    {c.candidateName} · {c.jobTitle} ({c.averageScore}/5)
                  </span>
                  <span className="text-ink2">{c.consensus}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function CapabilitiesInspectorPanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CapabilitiesResponse | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const res = await getJobsCapabilities();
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
            <CpuIcon className="size-3.5" />
          )}
          Inspect Live Elastic Capabilities
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {data ? (
        <div className="grid gap-2.5 text-[12px]">
          <div className="rounded-lg border border-edge bg-surface-100 p-3">
            <p className="font-semibold text-ink">
              Linear Jobs v{data.version} · {data.enabledCount}/{data.moduleCount} Elastic Modules
              Active · {data.atsAdapterCount} ATS Adapters
            </p>
            <p className="mt-1 text-ink2">
              DB: {data.readiness.database ? 'Ready' : 'Off'} · Mail:{' '}
              {data.readiness.mail ? 'Ready' : 'Off'} · AI: {data.readiness.ai ? 'Ready' : 'BYOK'} ·
              Extension: {data.readiness.extension ? 'Paired' : 'Not paired'}
            </p>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {data.modules.map((m) => (
              <div key={m.name} className="rounded-md border border-edge bg-panel px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-ink">{m.name}</strong>
                  <span className="text-ink2">{m.enabled ? 'active' : 'off'}</span>
                </div>
                <p className="mt-0.5 text-ink2">{m.summary}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
