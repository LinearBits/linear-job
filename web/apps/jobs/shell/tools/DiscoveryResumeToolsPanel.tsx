import { useState } from 'react';
import { AwardIcon, FileSearchIcon, FlameIcon, LayersIcon, Loader2Icon } from 'lucide-react';
import {
  analyzeJobDescription,
  auditResumeImpact,
  compareResumeFit,
  getCompanyRadarInsights,
  type CompanyRadarInsightsResponse,
  type CompareFitMatrixResponse,
  type JDAnalysisResult,
  type ResumeImpactAudit,
} from '@jobs/shell/jobs/data/elasticFeaturesApi';
import type { JobsToolContext } from './jobsToolTypes';

export function JDAnalyzerPanel({ context }: { readonly context?: JobsToolContext | undefined }) {
  const [title, setTitle] = useState(context?.title ?? '');
  const [company, setCompany] = useState(context?.company ?? '');
  const [url, setUrl] = useState(context?.url ?? '');
  const [description, setDescription] = useState(context?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<JDAnalysisResult | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    const res = await analyzeJobDescription({ title, company, url, description });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setResult(res.data);
  };

  return (
    <div className="grid gap-3.5">
      <div className="grid gap-2.5 sm:grid-cols-3">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Title
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Staff Software Engineer"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Company
          <input
            type="text"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Acme"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Posting URL
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://boards.greenhouse.io/..."
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
      </div>
      <label className="grid gap-1 text-[12px] font-medium text-ink2">
        Job description (instant zero-token analysis)
        <textarea
          rows={4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Paste the full job description..."
          className="rounded-md border border-edge bg-panel p-2.5 text-sm text-ink"
        />
      </label>
      <div>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void run()}
          disabled={busy}
          className="jobs-btn-hue"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <FileSearchIcon className="size-3.5" />
          )}
          Analyze Job Description
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {result ? (
        <section className="grid gap-2.5 rounded-lg border border-edge bg-surface-100 p-3.5 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-ink">
              Quality {result.qualityScore}/100 · {result.seniority || 'general'} ·{' '}
              {result.workMode || 'unspecified'}
            </strong>
            <span className="text-ink2">
              ATS: {result.ats.label} · Sponsorship: {result.sponsorship}
            </span>
          </div>
          {result.compensation.disclosed ? (
            <p className="font-medium text-good">
              Disclosed compensation: {result.compensation.excerpt}
            </p>
          ) : null}
          {result.skills.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {result.skills.slice(0, 16).map((sk) => (
                <span
                  key={sk}
                  className="rounded-full border border-edge bg-panel px-2 py-0.5 text-[12px] text-ink"
                >
                  {sk}
                </span>
              ))}
            </div>
          ) : null}
          {result.flags.length > 0 ? (
            <ul className="grid gap-1">
              {result.flags.map((f) => (
                <li key={f.code} className="rounded-md border border-edge bg-panel px-2.5 py-1.5">
                  <strong className="text-ink">{f.label}:</strong>{' '}
                  <span className="text-ink2">{f.detail}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {result.bestResume ? (
            <p className="text-ink2">
              Best matching résumé: <strong className="text-ink">{result.bestResume.title}</strong>{' '}
              ({result.bestResume.score}%)
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export function CompanyRadarPanel() {
  const [slugsText, setSlugsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CompanyRadarInsightsResponse | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const slugs = slugsText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await getCompanyRadarInsights(slugs.length ? slugs : undefined);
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
          Company slugs (optional, blank for all active)
          <input
            type="text"
            value={slugsText}
            onChange={(e) => setSlugsText(e.target.value)}
            placeholder="stripe, datadog, cloudflare"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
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
            <FlameIcon className="size-3.5" />
          )}
          Scan Hiring Surges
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
            Scanned {data.totalTrackedStats} employers ·{' '}
            <strong className="text-ink">{data.surgeCount} surging</strong> ·{' '}
            <strong className="text-ink">{data.warmOverlapCount} with warm CRM contacts</strong>
          </p>
          {data.insights.map((it) => (
            <div key={it.slug} className="rounded-md border border-edge bg-panel p-2.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="capitalize text-ink">{it.companyName}</strong>
                <span className="font-medium text-ink2">
                  Surge {it.surgeScore}/100 · {it.openRoles} open ({it.newRoles} new) ·{' '}
                  {it.remoteRatioPct}% remote
                </span>
              </div>
              {it.highlights.length > 0 ? (
                <p className="mt-0.5 text-ink2">{it.highlights.join(' · ')}</p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ResumeFitAndAuditPanel({
  context,
}: {
  readonly context?: JobsToolContext | undefined;
}) {
  const [title, setTitle] = useState(context?.title ?? 'Senior Backend Engineer');
  const [description, setDescription] = useState(context?.description ?? '');
  const [resumeId, setResumeId] = useState(context?.resumeId ?? '');
  const [busy, setBusy] = useState<'fit' | 'audit' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [matrix, setMatrix] = useState<CompareFitMatrixResponse | null>(null);
  const [audit, setAudit] = useState<ResumeImpactAudit | null>(null);

  const runMatrix = async () => {
    setBusy('fit');
    setError(null);
    const res = await compareResumeFit({
      applicationId: context?.applicationId ?? '',
      title,
      company: context?.company ?? '',
      description,
    });
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMatrix(res.data);
    if (!resumeId && res.data.rows[0]?.winnerResumeId) {
      setResumeId(res.data.rows[0].winnerResumeId);
    }
  };

  const runAudit = async () => {
    if (!resumeId.trim()) {
      setError('Enter a résumé UUID or run Fit Matrix first to auto-select your top résumé.');
      return;
    }
    setBusy('audit');
    setError(null);
    const res = await auditResumeImpact(resumeId.trim());
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setAudit(res.data);
  };

  return (
    <div className="grid gap-3.5">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Target role title
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Résumé UUID (for Bullet Impact Audit)
          <input
            type="text"
            value={resumeId}
            onChange={(e) => setResumeId(e.target.value)}
            placeholder="Auto-filled from Fit Matrix"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
      </div>
      <label className="grid gap-1 text-[12px] font-medium text-ink2">
        Job description to compare résumés against
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Paste skills & requirements..."
          className="rounded-md border border-edge bg-panel p-2 text-sm text-ink"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          tabIndex={0}
          type="button"
          onClick={() => void runMatrix()}
          disabled={busy !== null}
          className="jobs-btn-hue"
        >
          {busy === 'fit' ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <LayersIcon className="size-3.5" />
          )}
          Compare All Résumés
        </button>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void runAudit()}
          disabled={busy !== null}
          className="jobs-btn-soft"
        >
          {busy === 'audit' ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <AwardIcon className="size-3.5" />
          )}
          Audit Bullet Impact &amp; ATS
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {matrix ? (
        <section className="grid gap-2 rounded-lg border border-edge bg-surface-100 p-3 text-[12px]">
          <p className="font-semibold text-ink">
            Compared {matrix.resumeCount} résumé(s) across {matrix.targetCount} target(s)
          </p>
          {matrix.rows[0]?.rankings.map((r, i) => (
            <div
              key={r.resumeId}
              className="flex items-center justify-between gap-2 rounded-md border border-edge bg-panel px-2.5 py-1.5"
            >
              <span>
                #{i + 1} <strong className="text-ink">{r.title}</strong> ({r.verdict})
              </span>
              <span className="font-semibold tabular-nums text-ink">{r.score}%</span>
            </div>
          ))}
        </section>
      ) : null}
      {audit ? (
        <section className="grid gap-2 rounded-lg border border-edge bg-surface-100 p-3 text-[12px]">
          <p className="text-sm font-semibold text-ink">
            Impact Audit: Grade {audit.grade} ({audit.overallScore}/100) · {audit.quantificationPct}
            % quantified · {audit.strongVerbPct}% strong verbs
          </p>
          {audit.prioritizedFixes.length > 0 ? (
            <ul className="grid gap-1 text-ink2">
              {audit.prioritizedFixes.map((fix, i) => (
                <li key={i} className="rounded-md border border-edge bg-panel px-2.5 py-1.5">
                  {fix}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
