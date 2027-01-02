import { useState, type MouseEvent } from 'react';
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  FileCheck2Icon,
  PauseCircleIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { LandingFeedbackBadge, LandingLink } from '@/shell/landing/LandingPrimitives';
import type { LandingNavigate } from '@/shell/landing/landingNav';
import { JOBS_PATHS } from '@jobs/jobsPaths';

export type WorkflowTabId = 'tailor' | 'gate' | 'proof';

interface DemoRole {
  readonly id: 'backend' | 'platform';
  readonly company: string;
  readonly boardHost: string;
  readonly adapterLabel: string;
  readonly title: string;
  readonly meta: string;
  readonly skills: readonly string[];
  readonly baseMatch: number;
  readonly tailoredMatch: number;
  readonly interviewNote: string;
}

const DEMO_ROLES: readonly DemoRole[] = [
  {
    id: 'backend',
    company: 'Northstar Cloud',
    boardHost: 'boards.greenhouse.io',
    adapterLabel: 'Greenhouse',
    title: 'Senior Backend Engineer',
    meta: 'Remote · $175k–$210k',
    skills: ['Go', 'PostgreSQL', 'gRPC', 'Distributed Systems'],
    baseMatch: 75,
    tailoredMatch: 94,
    interviewNote: 'System Architecture & API Reliability Mock',
  },
  {
    id: 'platform',
    company: 'Meridian Data',
    boardHost: 'jobs.ashbyhq.com',
    adapterLabel: 'Ashby',
    title: 'Staff Full-Stack Engineer',
    meta: 'Hybrid · New York',
    skills: ['TypeScript', 'React', 'SQL', 'System Design'],
    baseMatch: 71,
    tailoredMatch: 92,
    interviewNote: 'Product & Technical Deep-Dive Mock',
  },
];

const PIPELINE_STAGES = ['Saved', 'Applied', 'Interview'] as const;

const WORKFLOW_TABS: ReadonlyArray<{ id: WorkflowTabId; label: string }> = [
  { id: 'tailor', label: 'Tailor & track' },
  { id: 'gate', label: 'Approval gate' },
  { id: 'proof', label: 'Apply proof' },
];

export function JobsWorkflowPreview({
  signedIn,
  onNavigate,
}: {
  readonly signedIn: boolean;
  readonly onNavigate: LandingNavigate;
}) {
  const [tab, setTab] = useState<WorkflowTabId>('tailor');
  const [roleIdx, setRoleIdx] = useState(0);
  const [tailored, setTailored] = useState(false);
  const [stageIdx, setStageIdx] = useState(0);
  const [draftApproved, setDraftApproved] = useState(false);
  const [captchaPaused, setCaptchaPaused] = useState(false);
  const [savedAnswer, setSavedAnswer] = useState(false);

  const role = DEMO_ROLES[roleIdx] ?? DEMO_ROLES[0]!;
  const stage = PIPELINE_STAGES[stageIdx] ?? 'Saved';
  const match = tailored ? role.tailoredMatch : role.baseMatch;

  const contextTag = tab === 'tailor' ? role.company : role.boardHost;

  return (
    <div
      className="jobs-workbench"
      data-testid="jobs-workflow-preview"
      aria-label="Interactive Linear Jobs workflow preview"
    >
      <div className="jobs-workbench__head">
        <div
          role="tablist"
          aria-label="Linear Jobs workflow stages"
          className="jobs-workbench__tabs"
        >
          {WORKFLOW_TABS.map((item) => {
            const active = item.id === tab;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                tabIndex={0}
                aria-selected={active}
                aria-controls="jobs-workbench-panel"
                onClick={() => setTab(item.id)}
                className="jobs-workbench__tab"
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <span className="jobs-workbench__tag">{contextTag}</span>
      </div>

      <div id="jobs-workbench-panel" role="tabpanel" className="jobs-workbench__body">
        {tab === 'tailor' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sample roles">
                {DEMO_ROLES.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    tabIndex={0}
                    aria-pressed={idx === roleIdx}
                    onClick={() => {
                      setRoleIdx(idx);
                      setTailored(false);
                      setStageIdx(0);
                    }}
                    className={cn('jobs-chip-btn', idx === roleIdx && 'is-active')}
                  >
                    {item.company}
                  </button>
                ))}
              </div>
              <span className="lb-tint-pill lb-tint-pill--emerald font-semibold tabular-nums">
                {match}% fit
              </span>
            </div>

            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-foreground">{role.title}</h3>
                <p className="text-xs text-foreground-light">
                  {role.company} · {role.meta}
                </p>
              </div>
              <span className="rounded-md border border-border-default bg-surface-75 px-2.5 py-1 text-xs font-semibold text-foreground">
                Pipeline: {stage}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {role.skills.map((skill) => (
                <span
                  key={skill}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs',
                    tailored
                      ? 'border-border-brand bg-surface-200 font-medium text-foreground'
                      : 'border-border-muted bg-surface-75 text-foreground-light',
                  )}
                >
                  {tailored ? (
                    <CheckIcon className="size-3 text-accent" aria-hidden="true" />
                  ) : null}
                  {skill}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-1.5" aria-label="Application pipeline stages">
              {PIPELINE_STAGES.map((label, idx) => (
                <div
                  key={label}
                  className={cn(
                    'rounded-md border px-2.5 py-2 text-center text-xs transition-colors',
                    idx === stageIdx
                      ? 'border-accent/60 bg-accent/15 font-semibold text-foreground'
                      : idx < stageIdx
                        ? 'border-border-brand bg-surface-200 font-medium text-foreground'
                        : 'border-border-muted bg-surface-75 font-medium text-foreground-light',
                  )}
                >
                  {label}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                tabIndex={0}
                type="button"
                onClick={() => setTailored(true)}
                className="lb-btn lb-btn--primary lb-btn--sm max-sm:min-h-11"
              >
                <SparklesIcon className="size-3.5" aria-hidden="true" />
                {tailored ? 'Résumé tailored' : 'Tailor résumé & kit'}
              </button>
              <button
                tabIndex={0}
                type="button"
                onClick={() => setStageIdx((curr) => (curr + 1) % PIPELINE_STAGES.length)}
                className="lb-btn lb-btn--ghost lb-btn--sm max-sm:min-h-11"
              >
                {stage === 'Interview'
                  ? 'Reset stage'
                  : `Advance to ${PIPELINE_STAGES[stageIdx + 1]}`}
              </button>
            </div>

            <LandingFeedbackBadge
              className="w-full"
              tone={tailored || stageIdx > 0 ? 'success' : 'info'}
            >
              {stage === 'Interview'
                ? `Interview stage active — ${role.interviewNote} queued in Interviews.`
                : tailored
                  ? `Tailored bullets raised role match to ${role.tailoredMatch}% and synced your cover letter.`
                  : 'Switch roles, tailor the résumé, or advance this application across stages.'}
            </LandingFeedbackBadge>
          </div>
        ) : tab === 'gate' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-foreground">
                  AI Apply · Preflight & Review
                </h3>
                <p className="text-xs text-foreground-light">
                  {role.company} · {role.adapterLabel} adapter · 60s board pacing
                </p>
              </div>
              <span
                className={cn(
                  'lb-tint-pill',
                  captchaPaused
                    ? 'lb-tint-pill--coral'
                    : draftApproved
                      ? 'lb-tint-pill--emerald'
                      : 'lb-tint-pill--amber',
                )}
              >
                {captchaPaused
                  ? 'CAPTCHA pause · refunded'
                  : draftApproved
                    ? 'Approved · ready'
                    : 'Needs you'}
              </span>
            </div>

            <div className="jobs-check-list">
              <div className="jobs-check-row">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">Pinned résumé digest</p>
                  <p className="text-foreground-light">
                    Backend-Staff-Northstar.pdf · SHA-256 locked
                  </p>
                </div>
                <span className="lb-tint-pill lb-tint-pill--emerald">Verified</span>
              </div>
              <div className="jobs-check-row">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">Freshness & dedicated OTP inbox</p>
                  <p className="text-foreground-light">
                    Published 6d ago (&lt;30d cap) · Inbox online
                  </p>
                </div>
                <span className="lb-tint-pill lb-tint-pill--emerald">Passed</span>
              </div>
            </div>

            <div className="rounded-lg border border-border-default bg-surface-75 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  Screening prompt · Required by ATS
                </span>
                <span className="text-xs font-medium text-foreground-light">0 credits spent</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-foreground-light">
                “Describe a distributed system reliability improvement you led.”
              </p>
              <p className="mt-2 rounded-md border border-border-muted bg-surface-100 px-3 py-2 text-xs leading-relaxed text-foreground">
                Re-architected our Kafka consumer retry pipeline with idempotent Postgres
                checkpoints, cutting replay lag by 72% across zero-downtime deploys.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                tabIndex={0}
                type="button"
                onClick={() => {
                  setCaptchaPaused(false);
                  setDraftApproved((curr) => !curr);
                }}
                className="lb-btn lb-btn--primary lb-btn--sm max-sm:min-h-11"
              >
                <ShieldCheckIcon className="size-3.5" aria-hidden="true" />
                {draftApproved ? 'Approved exact words' : 'Approve exact answer'}
              </button>
              <button
                tabIndex={0}
                type="button"
                onClick={() => setCaptchaPaused((curr) => !curr)}
                className="lb-btn lb-btn--ghost lb-btn--sm max-sm:min-h-11"
              >
                <PauseCircleIcon className="size-3.5" aria-hidden="true" />
                {captchaPaused ? 'Resume normal check' : 'Test CAPTCHA pause'}
              </button>
            </div>

            <LandingFeedbackBadge
              className="w-full"
              tone={captchaPaused ? 'warn' : draftApproved ? 'success' : 'info'}
            >
              {captchaPaused
                ? 'Runner stopped cleanly at an anti-bot challenge without guessing; held credit refunded.'
                : draftApproved
                  ? 'Exact approved words locked — nothing submits until you confirm.'
                  : 'New screening answers always pause for your review before any form submits.'}
            </LandingFeedbackBadge>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-foreground">Verified Submission Receipt</h3>
                <p className="text-xs text-foreground-light">
                  {role.company} · Submitted via {role.adapterLabel} runner · 1 credit
                </p>
              </div>
              <span className="lb-tint-pill lb-tint-pill--emerald">
                <CheckCircle2Icon className="size-3" aria-hidden="true" />
                Verified sent
              </span>
            </div>

            <div className="jobs-check-list">
              <div className="jobs-check-row">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">Submitted résumé snapshot</p>
                  <p className="text-foreground-light">Tailored PDF attached · SHA-256 archived</p>
                </div>
                <span className="font-mono text-xs text-foreground-light">sha256:9f4c…e821</span>
              </div>
              <div className="jobs-check-row">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">Approved cover letter & answer</p>
                  <p className="text-foreground-light">
                    Exact wording logged · reusable in Answer Vault
                  </p>
                </div>
                <span className="lb-tint-pill lb-tint-pill--sky">Archived</span>
              </div>
              <div className="jobs-check-row">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">Auto-refund protection</p>
                  <p className="text-foreground-light">
                    Cancelled preflight or paused runs cost 0 credits
                  </p>
                </div>
                <span className="lb-tint-pill lb-tint-pill--emerald">Protected</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                tabIndex={0}
                type="button"
                onClick={() => setSavedAnswer(true)}
                className="lb-btn lb-btn--ghost lb-btn--sm max-sm:min-h-11"
              >
                <FileCheck2Icon className="size-3.5" aria-hidden="true" />
                {savedAnswer ? 'Saved to Answer Vault' : 'Save reusable answer to vault'}
              </button>
            </div>

            <LandingFeedbackBadge className="w-full" tone={savedAnswer ? 'success' : 'info'}>
              {savedAnswer
                ? 'Answer Vault updated — future roles pre-fill this exact approved response.'
                : 'Every submission records a cryptographic receipt beside your application timeline.'}
            </LandingFeedbackBadge>
          </div>
        )}

        <div className="jobs-workbench__footer">
          <LandingLink
            href={JOBS_PATHS.applyAI}
            onNavigate={onNavigate}
            className="inline-flex min-h-9 items-center text-xs font-medium text-foreground-light hover:text-foreground"
          >
            Open AI Apply workspace
          </LandingLink>
          <LandingLink
            href={signedIn ? JOBS_PATHS.pipeline : JOBS_PATHS.search}
            onNavigate={(href: string, event?: MouseEvent<HTMLAnchorElement>) =>
              onNavigate(href, event)
            }
            className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-accent hover:underline"
          >
            {signedIn ? 'Open Pipeline' : 'Explore open roles'}
            <ArrowRightIcon className="size-3.5" aria-hidden="true" />
          </LandingLink>
        </div>
      </div>
    </div>
  );
}
