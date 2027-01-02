import { useState } from 'react';
import {
  ActivityIcon,
  CalendarClockIcon,
  CheckSquareIcon,
  Loader2Icon,
  TrendingUpIcon,
} from 'lucide-react';
import {
  getApplicationHealth,
  getFollowUpSequence,
  getPipelineForecast,
  runBulkApplications,
  type ApplicationHealthSummary,
  type BulkApplicationResponse,
  type FollowUpSequencePlan,
  type PipelineForecast,
} from '@jobs/shell/jobs/data/elasticFeaturesApi';
import type { JobsToolContext } from './jobsToolTypes';

export function PipelineHealthPanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ApplicationHealthSummary | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const res = await getApplicationHealth(50);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  };

  return (
    <div className="grid gap-3.5">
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
            <ActivityIcon className="size-3.5" />
          )}
          Scan Application Momentum &amp; Ghost Risk
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {data ? (
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <MetricBox label="Avg momentum" value={`${data.avgMomentumScore}/100`} />
            <MetricBox label="Healthy" value={String(data.healthyCount)} />
            <MetricBox label="At risk" value={String(data.atRiskCount)} />
            <MetricBox label="Ghost likely" value={String(data.ghostLikelyCount)} />
          </div>
          {data.items.length === 0 ? (
            <p className="text-[12px] text-ink2">No active applications found yet.</p>
          ) : (
            <ul className="grid gap-2">
              {data.items.map((item) => (
                <li
                  key={item.applicationId}
                  className="rounded-md border border-edge bg-panel p-3 text-[12px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-ink">
                      {item.jobTitle} · {item.jobCompany}
                    </strong>
                    <span className="rounded-full border border-edge px-2 py-0.5 font-medium text-ink2">
                      {item.momentumScore}/100 · {item.healthBand} · {item.daysInStage}d
                    </span>
                  </div>
                  <p className="mt-1 text-ink2">Next: {item.actionLabel}</p>
                  {item.signals.length > 0 ? (
                    <p className="mt-0.5 text-ink3">{item.signals.join(' · ')}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function PipelineBulkPanel({ context }: { readonly context?: JobsToolContext | undefined }) {
  const [idsText, setIdsText] = useState(context?.applicationId ?? '');
  const [action, setAction] = useState<
    | 'move_status'
    | 'add_tag'
    | 'remove_tag'
    | 'set_priority'
    | 'snooze'
    | 'schedule_follow_up'
    | 'archive'
  >('add_tag');
  const [status, setStatus] = useState('applied');
  const [tag, setTag] = useState('high-fit');
  const [priority, setPriority] = useState('high');
  const [days, setDays] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkApplicationResponse | null>(null);

  const run = async () => {
    const applicationIds = idsText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    setBusy(true);
    setError(null);
    const res = await runBulkApplications({
      applicationIds,
      action,
      status,
      tag,
      priority,
      snoozeDays: days,
      followUpDays: days,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setResult(res.data);
  };

  return (
    <div className="grid gap-3">
      <label className="grid gap-1 text-[12px] font-medium text-ink2">
        Application UUIDs (comma or newline separated, up to 50)
        <textarea
          rows={3}
          value={idsText}
          onChange={(e) => setIdsText(e.target.value)}
          placeholder="Paste one or more application IDs..."
          className="rounded-md border border-edge bg-panel p-2 text-sm text-ink"
        />
      </label>
      <div className="flex flex-wrap items-end gap-2.5">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Bulk action
          <select
            value={action}
            onChange={(e) => setAction(e.target.value as typeof action)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            <option value="add_tag">Add tag</option>
            <option value="remove_tag">Remove tag</option>
            <option value="move_status">Move stage</option>
            <option value="set_priority">Set priority</option>
            <option value="schedule_follow_up">Schedule follow-up</option>
            <option value="snooze">Snooze</option>
            <option value="archive">Archive</option>
          </select>
        </label>
        {action === 'move_status' ? (
          <label className="grid gap-1 text-[12px] font-medium text-ink2">
            Target status
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
            >
              <option value="saved">Saved</option>
              <option value="applied">Applied</option>
              <option value="interviewing">Interviewing</option>
              <option value="offer">Offer</option>
              <option value="no_response">No response</option>
              <option value="withdrawn">Withdrawn</option>
            </select>
          </label>
        ) : null}
        {action === 'add_tag' || action === 'remove_tag' ? (
          <label className="grid gap-1 text-[12px] font-medium text-ink2">
            Tag
            <input
              type="text"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
            />
          </label>
        ) : null}
        {action === 'set_priority' ? (
          <label className="grid gap-1 text-[12px] font-medium text-ink2">
            Priority
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
            >
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
        ) : null}
        {action === 'snooze' || action === 'schedule_follow_up' ? (
          <label className="grid gap-1 text-[12px] font-medium text-ink2">
            Days
            <input
              type="number"
              min={1}
              max={90}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="h-9 w-24 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
            />
          </label>
        ) : null}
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
            <CheckSquareIcon className="size-3.5" />
          )}
          Run Bulk Triage
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {result ? (
        <p
          role="status"
          className="rounded-md border border-good/40 bg-good/10 px-3 py-2 text-[12px] text-ink"
        >
          Updated {result.updatedCount} application(s), skipped {result.skippedCount}.
        </p>
      ) : null}
    </div>
  );
}

export function PipelineForecastPanel() {
  const [windowDays, setWindowDays] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<PipelineForecast | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const res = await getPipelineForecast(windowDays);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  };

  return (
    <div className="grid gap-3.5">
      <div className="flex flex-wrap items-end gap-2.5">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Lookback window
          <select
            value={windowDays}
            onChange={(e) => setWindowDays(Number(e.target.value))}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            <option value={30}>30 days</option>
            <option value={60}>60 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void load()}
          disabled={busy}
          className="jobs-btn-hue h-9"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <TrendingUpIcon className="size-3.5" />
          )}
          Compute Offer Forecast
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {data ? (
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <MetricBox
              label="Est. weeks to offer"
              value={data.estimatedWeeksToOffer ? `~${data.estimatedWeeksToOffer}w` : '—'}
            />
            <MetricBox label="30d interviews" value={String(data.expectedInterviews30d)} />
            <MetricBox label="Weekly pace" value={`${data.weeklyPace}/wk`} />
            <MetricBox label="Target pace" value={`${data.recommendedWeeklyPace}/wk`} />
          </div>
          <ul className="grid gap-1.5 text-[12px] text-ink2">
            {data.insights.map((tip, idx) => (
              <li key={idx} className="rounded-md border border-edge bg-panel px-3 py-2">
                {tip}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function FollowUpSequencePanel({
  context,
}: {
  readonly context?: JobsToolContext | undefined;
}) {
  const [appId, setAppId] = useState(context?.applicationId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<FollowUpSequencePlan | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const res = await getFollowUpSequence(appId.trim());
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPlan(res.data);
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-[12px] font-medium text-ink2">
          Tracked application ID
          <input
            type="text"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            placeholder="Application UUID"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void load()}
          disabled={busy || !appId.trim()}
          className="jobs-btn-hue h-9"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <CalendarClockIcon className="size-3.5" />
          )}
          Generate 3-Touch Sequence
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {plan ? (
        <div className="grid gap-2">
          <p className="text-[12px] font-semibold text-ink">
            {plan.jobTitle} at {plan.jobCompany} · Cadence: {plan.cadenceKind}
          </p>
          {plan.steps.map((s) => (
            <article
              key={s.stepNumber}
              className="grid gap-1 rounded-md border border-edge bg-panel p-3 text-[12px]"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-ink">{s.label}</strong>
                <span className="text-ink2">
                  Day +{s.dayOffset} · {s.channel}
                </span>
              </div>
              <p className="font-medium text-ink2">Subject: {s.subject}</p>
              <pre className="whitespace-pre-wrap font-sans text-[12px] text-ink">{s.body}</pre>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MetricBox({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="rounded-md border border-edge bg-surface-100 px-3 py-2">
      <p className="text-[12px] text-ink3">{label}</p>
      <p className="text-base font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}
