import { useState } from 'react';
import {
  CheckCircle2Icon,
  ClipboardCheckIcon,
  InboxIcon,
  Loader2Icon,
  PenToolIcon,
} from 'lucide-react';
import {
  generateCoverLetterVariants,
  getAnswerReadinessMatrix,
  getMailInboxInsights,
  type AnswerReadinessMatrix,
  type CoverLetterVariantsResponse,
  type MailInboxInsights,
} from '@jobs/shell/jobs/data/elasticFeaturesApi';
import type { JobsToolContext } from './jobsToolTypes';

export function CoverLetterVariantsPanel({
  context,
}: {
  readonly context?: JobsToolContext | undefined;
}) {
  const [title, setTitle] = useState(context?.title ?? '');
  const [company, setCompany] = useState(context?.company ?? '');
  const [highlight, setHighlight] = useState('');
  const [jobDescription, setJobDescription] = useState(context?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CoverLetterVariantsResponse | null>(null);

  const generate = async () => {
    setBusy(true);
    setError(null);
    const res = await generateCoverLetterVariants({ title, company, highlight, jobDescription });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  };

  return (
    <div className="grid gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-[12px] font-medium text-ink2">
          Role title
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
            placeholder="LinearBits"
            className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
      </div>
      <label className="grid gap-1 text-[12px] font-medium text-ink2">
        Top quantified achievement (optional)
        <input
          type="text"
          value={highlight}
          onChange={(e) => setHighlight(e.target.value)}
          placeholder="Cut p99 API latency by 60% across 20M daily requests"
          className="h-9 rounded-md border border-edge bg-panel px-2.5 text-sm text-ink"
        />
      </label>
      <label className="grid gap-1 text-[12px] font-medium text-ink2">
        Job description (for skill grounding)
        <textarea
          rows={3}
          value={jobDescription}
          onChange={(e) => setJobDescription(e.target.value)}
          placeholder="Paste key responsibilities and skills..."
          className="rounded-md border border-edge bg-panel p-2 text-sm text-ink"
        />
      </label>
      <div>
        <button
          tabIndex={0}
          type="button"
          onClick={() => void generate()}
          disabled={busy}
          className="jobs-btn-hue"
        >
          {busy ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <PenToolIcon className="size-3.5" />
          )}
          Generate 3 Cover Letter Angles
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {data ? (
        <div className="grid gap-2.5">
          {data.variants.map((v) => (
            <article
              key={v.id}
              className="grid gap-1.5 rounded-md border border-edge bg-panel p-3 text-[12px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm text-ink">{v.label}</strong>
                <span className="text-ink2">
                  {v.wordCount} words · {v.keywordCoveragePct}% keyword match · {v.tone}
                </span>
              </div>
              <p className="font-medium text-ink2">Subject: {v.subject}</p>
              <pre className="whitespace-pre-wrap font-sans text-[12px] text-ink">{v.body}</pre>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function AnswerReadinessPanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [matrix, setMatrix] = useState<AnswerReadinessMatrix | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const res = await getAnswerReadinessMatrix();
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMatrix(res.data);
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
            <ClipboardCheckIcon className="size-3.5" />
          )}
          Audit 8 ATS Screening Domains
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {matrix ? (
        <div className="grid gap-2.5 text-[12px]">
          <div className="rounded-lg border border-edge bg-surface-100 px-3 py-2 font-semibold text-ink">
            Vault Readiness: {matrix.overallScore}% ({matrix.readyDomains}/{matrix.totalDomains}{' '}
            domains complete · {matrix.savedAnswers} saved answers)
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {matrix.domains.map((d) => (
              <div key={d.domainId} className="rounded-md border border-edge bg-panel p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-ink">{d.label}</strong>
                  <span className="text-ink2">
                    {d.coveredItems}/{d.requiredItems} ({d.status})
                  </span>
                </div>
                {d.missingPrompts.length > 0 ? (
                  <p className="mt-1 text-ink2">Missing: {d.missingPrompts.join(', ')}</p>
                ) : (
                  <p className="mt-1 flex items-center gap-1 text-good">
                    <CheckCircle2Icon className="size-3.5" aria-hidden />
                    Ready for autofill
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function InboxSLAPanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<MailInboxInsights | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    const res = await getMailInboxInsights();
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
            <InboxIcon className="size-3.5" />
          )}
          Analyze Recruiter Reply SLAs
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {data ? (
        <div className="grid gap-2.5 text-[12px]">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-md border border-edge bg-surface-100 px-3 py-2">
              <p className="text-ink3">Urgent</p>
              <p className="text-base font-semibold text-ink">{data.urgentActionCount}</p>
            </div>
            <div className="rounded-md border border-edge bg-surface-100 px-3 py-2">
              <p className="text-ink3">Waiting on you</p>
              <p className="text-base font-semibold text-ink">{data.waitingOnCandidate}</p>
            </div>
            <div className="rounded-md border border-edge bg-surface-100 px-3 py-2">
              <p className="text-ink3">Waiting on employer</p>
              <p className="text-base font-semibold text-ink">{data.waitingOnRecruiter}</p>
            </div>
            <div className="rounded-md border border-edge bg-surface-100 px-3 py-2">
              <p className="text-ink3">Unread threads</p>
              <p className="text-base font-semibold text-ink">{data.unreadThreads}</p>
            </div>
          </div>
          {data.actionQueue.length === 0 ? (
            <p className="text-ink2">No overdue or urgent mail threads found.</p>
          ) : (
            <ul className="grid gap-1.5">
              {data.actionQueue.map((item) => (
                <li key={item.threadId} className="rounded-md border border-edge bg-panel p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-ink">{item.subject || item.counterpart}</strong>
                    <span className="rounded-full border border-edge px-2 py-0.5 text-ink2">
                      {item.urgency} · {item.hoursWaiting}h
                    </span>
                  </div>
                  <p className="mt-0.5 text-ink2">
                    {item.counterpart} · {item.suggestedAction}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
