import { useState } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  Loader2Icon,
  RocketIcon,
  ShieldCheckIcon,
  SparklesIcon,
  ZapIcon,
} from 'lucide-react';
import {
  executeExpressApply,
  listATSAdapters,
  optimizeAIApplyQueue,
  planSmartApply,
  predictScreeningQuestions,
  type ATSAdapterSpec,
  type ExpressApplyResponse,
  type OptimizeQueueResponse,
  type PredictQuestionsResponse,
  type SmartApplyPlan,
} from '@jobs/shell/jobs/data/elasticFeaturesApi';
import type { JobsToolContext } from './jobsToolTypes';

export function SmartApplyPanel({ context }: { readonly context?: JobsToolContext | undefined }) {
  const [title, setTitle] = useState(context?.title ?? '');
  const [company, setCompany] = useState(context?.company ?? '');
  const [url, setUrl] = useState(context?.url ?? '');
  const [applyEmail, setApplyEmail] = useState('');
  const [description, setDescription] = useState(context?.description ?? '');
  const [channel, setChannel] = useState<'auto' | 'assisted' | 'ai_apply' | 'save_only'>('auto');
  const [followUpDays, setFollowUpDays] = useState(5);
  const [busy, setBusy] = useState<'plan' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<SmartApplyPlan | null>(null);
  const [outcome, setOutcome] = useState<ExpressApplyResponse | null>(null);

  const runPlan = async () => {
    setBusy('plan');
    setError(null);
    const res = await planSmartApply({
      applicationId: context?.applicationId ?? '',
      jobId: context?.jobId ?? '',
      title,
      company,
      url,
      applyEmail,
      description,
    });
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPlan(res.data);
  };

  const runExpress = async () => {
    setBusy('apply');
    setError(null);
    const res = await executeExpressApply({
      applicationId: context?.applicationId ?? '',
      jobId: context?.jobId ?? '',
      title,
      company,
      url,
      description,
      channel,
      resumeId: plan?.recommendedResume?.resumeId ?? context?.resumeId ?? '',
      followUpDays,
    });
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setOutcome(res.data);
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Role title
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Senior Backend Engineer"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Company
          <input
            type="text"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Stripe"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Employer posting URL
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://boards.greenhouse.io/company/jobs/123"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Direct apply email (optional)
          <input
            type="email"
            value={applyEmail}
            onChange={(e) => setApplyEmail(e.target.value)}
            placeholder="jobs@company.com"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
      </div>

      <label className="grid gap-1 text-[12px] font-medium text-ink2">
        Job description (for best résumé matching &amp; ATS routing)
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Paste key requirements or job description..."
          className="rounded-md border border-edge bg-panel p-2.5 text-sm text-ink"
        />
      </label>

      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Apply channel
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value as typeof channel)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            <option value="auto">Auto-route (Recommended)</option>
            <option value="assisted">Express Assisted Apply (Mark Applied)</option>
            <option value="ai_apply">Queue AI Apply</option>
            <option value="save_only">Save &amp; Attach Résumé Only</option>
          </select>
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Auto follow-up (days)
          <input
            type="number"
            min={0}
            max={60}
            value={followUpDays}
            onChange={(e) => setFollowUpDays(Number(e.target.value))}
            className="h-9 w-24 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void runPlan()}
          disabled={busy !== null}
          className="jobs-btn-soft h-9"
        >
          {busy === 'plan' ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <SparklesIcon className="size-3.5" />
          )}
          Check Readiness
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void runExpress()}
          disabled={busy !== null}
          className="jobs-btn-hue h-9"
        >
          {busy === 'apply' ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <RocketIcon className="size-3.5" />
          )}
          Express Apply Now
        </button>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-bad/40 bg-bad/10 px-3 py-2 text-[12px] text-bad"
        >
          {error}
        </p>
      ) : null}

      {plan ? (
        <section className="grid gap-2.5 rounded-lg border border-edge bg-surface-100 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">
              Smart Apply Blueprint · {plan.confidenceScore}/100 confidence
            </h3>
            <span className="rounded-full border border-edge px-2.5 py-0.5 text-[12px] font-medium text-ink2">
              Channel: {plan.recommendedChannel} · ATS: {plan.ats.label} (~{plan.estimatedSeconds}s)
            </span>
          </div>
          {plan.recommendedResume ? (
            <p className="text-[12px] text-ink2">
              Best résumé: <strong className="text-ink">{plan.recommendedResume.title}</strong> (
              {plan.recommendedResume.score}% fit — {plan.recommendedResume.verdict})
            </p>
          ) : null}
          {plan.actionItems.length > 0 ? (
            <ul className="grid gap-1.5">
              {plan.actionItems.map((item) => (
                <li
                  key={item.code}
                  className="flex items-start gap-2 rounded-md border border-edge bg-panel px-2.5 py-2 text-[12px]"
                >
                  <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
                  <div>
                    <p className="font-medium text-ink">{item.label}</p>
                    <p className="text-ink2">{item.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-1.5 text-[12px] text-good">
              <CheckCircle2Icon className="size-3.5" aria-hidden />
              All profile essentials and eligibility checks passed.
            </p>
          )}
        </section>
      ) : null}

      {outcome ? (
        <section
          role="status"
          className="grid gap-1.5 rounded-lg border border-good/40 bg-good/10 p-3.5 text-[12px]"
        >
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
            <CheckCircle2Icon className="size-4 text-good" aria-hidden />
            Express Apply {outcome.status.toUpperCase()} ({outcome.channel})
          </p>
          <p className="text-ink2">{outcome.nextStep}</p>
          {outcome.application ? (
            <p className="text-ink2">
              Tracked: <strong className="text-ink">{outcome.application.jobTitle}</strong> at{' '}
              <strong className="text-ink">{outcome.application.jobCompany}</strong> (stage:{' '}
              {outcome.application.status})
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export function QuestionPredictorPanel({
  context,
}: {
  readonly context?: JobsToolContext | undefined;
}) {
  const [url, setUrl] = useState(context?.url ?? 'https://boards.greenhouse.io/company/jobs/123');
  const [company, setCompany] = useState(context?.company ?? '');
  const [description, setDescription] = useState(context?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PredictQuestionsResponse | null>(null);

  const predict = async () => {
    setBusy(true);
    setError(null);
    const res = await predictScreeningQuestions({ url, company, description });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setResult(res.data);
  };

  return (
    <div className="grid gap-3.5">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          ATS / Employer URL
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Company (optional)
          <input
            type="text"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
      </div>
      <label className="grid gap-1 text-[12px] font-medium text-ink2">
        Job description (detects clearance / relocation questions)
        <textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="rounded-md border border-edge bg-panel p-2 text-sm text-ink"
        />
      </label>
      <div>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void predict()}
          disabled={busy}
          className="jobs-btn-hue"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <ShieldCheckIcon className="size-3.5" />
          )}
          Predict ATS Questions &amp; Gaps
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {result ? (
        <div className="grid gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-surface-100 px-3 py-2 text-[12px]">
            <strong className="text-ink">
              {result.ats.label} · {result.coveragePct}% Auto-Fill Coverage
            </strong>
            <span className="text-ink2">
              {result.resolvedCount} resolved · {result.gapCount} gaps · {result.manualOnlyCount}{' '}
              manual
            </span>
          </div>
          <ul className="grid gap-1.5">
            {result.questions.map((q) => (
              <li
                key={q.key}
                className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-edge bg-panel px-3 py-2 text-[12px]"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink">{q.label}</p>
                  <p className="text-ink2">
                    {q.status === 'resolved'
                      ? `Answer (${q.source}): ${q.suggestedValue}`
                      : (q.fixHint ?? 'Requires candidate input')}
                  </p>
                </div>
                <span className="rounded-full border border-edge px-2 py-0.5 text-[12px] font-medium text-ink2">
                  {q.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function QueueAndATSPanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queue, setQueue] = useState<OptimizeQueueResponse | null>(null);
  const [adapters, setAdapters] = useState<ATSAdapterSpec[] | null>(null);

  const loadOptimization = async (apply: boolean) => {
    setBusy(true);
    setError(null);
    const res = await optimizeAIApplyQueue(apply);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setQueue(res.data);
  };

  const loadAdapters = async () => {
    setBusy(true);
    setError(null);
    const res = await listATSAdapters();
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setAdapters(res.data.adapters ?? []);
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <button
          tabIndex={0}
          type="button"
          onClick={() => void loadOptimization(false)}
          disabled={busy}
          className="jobs-btn-soft"
        >
          <ZapIcon className="size-3.5" />
          Preview Queue Optimization
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void loadOptimization(true)}
          disabled={busy}
          className="jobs-btn-hue"
        >
          Apply Optimal Order
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void loadAdapters()}
          disabled={busy}
          className="jobs-btn-soft"
        >
          Inspect 24 ATS Adapters
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {queue ? (
        <section className="grid gap-2 rounded-lg border border-edge bg-surface-100 p-3 text-[12px]">
          <p className="font-semibold text-ink">
            Queued runs: {queue.totalQueued}{' '}
            {queue.applied ? `(reordered ${queue.reordered})` : '(preview)'}
          </p>
          {queue.rankedRuns.length === 0 ? (
            <p className="text-ink2">
              No queued runs right now. Queue applications from Smart Apply or AI Apply.
            </p>
          ) : (
            <ul className="grid gap-1.5">
              {queue.rankedRuns.map((item) => (
                <li
                  key={item.runId}
                  className="flex items-center justify-between gap-2 rounded-md border border-edge bg-panel px-2.5 py-1.5"
                >
                  <div>
                    <p className="font-medium text-ink">
                      #{item.optimalPosition} {item.jobTitle} · {item.jobCompany}
                    </p>
                    <p className="text-ink2">{item.reasons.join(' · ')}</p>
                  </div>
                  <span className="font-semibold tabular-nums text-ink">
                    {item.priorityScore}/100
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      {adapters ? (
        <section className="grid gap-2">
          <h3 className="text-sm font-semibold text-ink">
            Supported ATS Adapters ({adapters.length})
          </h3>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {adapters.map((a) => (
              <div
                key={a.id}
                className="rounded-md border border-edge bg-panel px-3 py-2 text-[12px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-ink">{a.label}</strong>
                  <span className="rounded-full border border-edge px-2 py-0.5 text-[12px] text-ink2">
                    {a.automationTier}
                  </span>
                </div>
                <p className="mt-0.5 text-ink2">
                  ~{a.typicalFillSeconds}s ·{' '}
                  {a.requiresAccount ? 'Portal account' : 'No account needed'}
                  {a.successRate !== undefined ? ` · ${Math.round(a.successRate)}% success` : ''}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
