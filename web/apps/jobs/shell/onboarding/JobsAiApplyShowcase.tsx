import { useState } from 'react';
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  FileCheck2Icon,
  LockKeyholeIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TimerIcon,
  WandSparklesIcon,
} from 'lucide-react';
import {
  LandingFeedbackBadge,
  LandingLink,
  LandingSectionHeader,
  LandingSegmentedTabs,
  type SegmentedTabItem,
} from '@/shell/landing/LandingPrimitives';
import type { LandingNavigate } from '@/shell/landing/landingNav';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsLiveFeedbackStage } from './JobsLiveFeedbackStage';

type AiApplyTab = 'preflight' | 'review' | 'receipt';

const AI_APPLY_TABS: readonly SegmentedTabItem<AiApplyTab>[] = [
  { id: 'preflight', label: '1. Preflight' },
  { id: 'review', label: '2. Needs you' },
  { id: 'receipt', label: '3. Proof' },
];

const PREFLIGHT_CHECKS = [
  {
    label: 'Pinned résumé attachment',
    detail: 'Backend-Staff-Northstar.pdf · SHA-256 locked',
    badge: 'Verified',
  },
  {
    label: 'Posting eligibility & freshness',
    detail: 'Active · published 6 days ago (under 30-day cap)',
    badge: 'Eligible',
  },
  {
    label: 'Dedicated apply inbox',
    detail: 'alex@careers.linearbits.com · OTP reader live',
    badge: 'Ready',
  },
  {
    label: 'Adaptive ATS pacing & credit',
    detail: 'Greenhouse · 60s gap · 1 credit held (refunds on cancel)',
    badge: 'Paced',
  },
] as const;

export function JobsAiApplyShowcase({
  signedIn,
  onNavigate,
}: {
  readonly signedIn: boolean;
  readonly onNavigate: LandingNavigate;
}) {
  const [tab, setTab] = useState<AiApplyTab>('preflight');
  const [simulated, setSimulated] = useState(false);
  const [draftApproved, setDraftApproved] = useState(false);
  const [savedToLibrary, setSavedToLibrary] = useState(false);

  return (
    <section
      id="ai-apply-spotlight"
      className="lb-band lb-band--surface"
      aria-labelledby="jobs-ai-apply-title"
    >
      <div className="lb-landing__container space-y-6">
        <LandingSectionHeader
          titleId="jobs-ai-apply-title"
          eyebrow="AI Apply · Built-in guardrails"
          title="Automation that checks first, paces safely, and waits for your approval"
          subtitle="You pick every job. AI Apply verifies your résumé attachment, pauses whenever a new answer or cover letter needs review, skips CAPTCHAs without guessing, and hands back a receipt."
          action={
            <LandingLink
              href={JOBS_PATHS.applyAI}
              onNavigate={onNavigate}
              className="inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline"
            >
              <span>Open AI Apply cockpit</span>
              <ArrowRightIcon className="size-4" aria-hidden="true" />
            </LandingLink>
          }
        />

        <div className="jobs-ai-deck-grid">
          {/* Interactive AI Apply Control Deck */}
          <div className="lb-stage" data-testid="jobs-ai-apply-deck">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-muted bg-surface-75 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="lb-tint-icon--sky grid size-7 place-items-center rounded-md border">
                  <WandSparklesIcon className="size-3.5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-foreground">AI Apply Run Inspector</p>
                  <p className="font-mono text-xs text-foreground-lighter">
                    Northstar Cloud · Greenhouse adapter
                  </p>
                </div>
              </div>
              <LandingSegmentedTabs
                ariaLabel="AI Apply run stages"
                items={AI_APPLY_TABS}
                value={tab}
                onChange={setTab}
                panelId="jobs-ai-apply-panel"
              />
            </div>

            <div id="jobs-ai-apply-panel" role="tabpanel" className="jobs-ai-deck-panel p-4 sm:p-5">
              {tab === 'preflight' && (
                <>
                  <div className="space-y-2">
                    {PREFLIGHT_CHECKS.map((check) => (
                      <div key={check.label} className="jobs-check-row">
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground">{check.label}</p>
                          <p className="text-foreground-light">{check.detail}</p>
                        </div>
                        <span className="lb-tint-pill lb-tint-pill--emerald">
                          <CheckCircle2Icon className="size-3" aria-hidden="true" />
                          {check.badge}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => setSimulated((curr) => !curr)}
                        className="lb-btn lb-btn--primary lb-btn--sm"
                      >
                        <ShieldCheckIcon className="size-3.5" aria-hidden="true" />
                        <span>
                          {simulated ? 'Dry-run verified (0 credits)' : 'Run dry-run check'}
                        </span>
                      </button>
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => setTab('review')}
                        className="lb-btn lb-btn--ghost lb-btn--sm"
                      >
                        <span>Inspect review gate</span>
                        <ArrowRightIcon className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <LandingFeedbackBadge className="w-full" tone={simulated ? 'success' : 'info'}>
                      {simulated
                        ? 'Preflight passed with 0 credits spent — ready to fill in your own Chrome browser.'
                        : 'Simulate any queued application before spending a single apply credit.'}
                    </LandingFeedbackBadge>
                  </div>
                </>
              )}

              {tab === 'review' && (
                <>
                  <div className="space-y-2.5 rounded-lg border border-border-default bg-surface-75 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <SparklesIcon
                          className="size-3.5 text-[var(--tint-violet)]"
                          aria-hidden="true"
                        />
                        <span>
                          {draftApproved
                            ? 'Screening answer approved for submission'
                            : 'Drafted screening answer held for review'}
                        </span>
                      </span>
                      <span
                        className={
                          draftApproved
                            ? 'lb-tint-pill lb-tint-pill--emerald'
                            : 'lb-tint-pill lb-tint-pill--amber'
                        }
                      >
                        {draftApproved ? 'Approved' : 'Needs you'}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-foreground-light">
                      “Describe a distributed system reliability improvement you led.”
                    </p>
                    <p className="rounded-md border border-border-muted bg-surface-100 p-2.5 text-xs leading-relaxed text-foreground">
                      Led PostgreSQL read-replica failover and idempotent webhook processing in Go,
                      cutting p99 checkout latency by 42% across multi-region traffic.
                    </p>
                    <div className="flex flex-wrap gap-1.5 text-xs text-foreground-lighter">
                      <span className="lb-tint-pill">Cover letter attached</span>
                      <span className="lb-tint-pill">CAPTCHA pauses automatically</span>
                      <span className="lb-tint-pill">Zero guessed attestations</span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => setDraftApproved((curr) => !curr)}
                        className="lb-btn lb-btn--primary lb-btn--sm"
                      >
                        <CheckCircle2Icon className="size-3.5" aria-hidden="true" />
                        <span>
                          {draftApproved ? 'Approved · Queued to submit' : 'Approve exact text'}
                        </span>
                      </button>
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => setTab('receipt')}
                        className="lb-btn lb-btn--ghost lb-btn--sm"
                      >
                        <span>View submission proof</span>
                        <ArrowRightIcon className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <LandingFeedbackBadge
                      className="w-full"
                      tone={draftApproved ? 'success' : 'info'}
                    >
                      {draftApproved
                        ? 'Approved words locked — the runner will submit only this exact text.'
                        : 'New or edited AI drafts always pause at Submit until you approve.'}
                    </LandingFeedbackBadge>
                  </div>
                </>
              )}

              {tab === 'receipt' && (
                <>
                  <div className="space-y-2.5">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="rounded-lg border border-border-default bg-surface-75 p-3">
                        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground-light">
                          <LockKeyholeIcon className="size-3.5 text-accent" aria-hidden="true" />
                          <span>Submission receipt</span>
                        </p>
                        <p className="mt-1 font-mono text-xs font-semibold text-foreground">
                          sha256:9f4c…e821
                        </p>
                        <p className="mt-0.5 text-xs text-foreground-lighter">
                          Pinned résumé copy &amp; timestamp archived
                        </p>
                      </div>
                      <div className="rounded-lg border border-border-default bg-surface-75 p-3">
                        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground-light">
                          <TimerIcon
                            className="size-3.5 text-[var(--tint-sky)]"
                            aria-hidden="true"
                          />
                          <span>Respectful pacing</span>
                        </p>
                        <p className="mt-1 text-sm font-semibold text-foreground">
                          1 credit · Verified sent
                        </p>
                        <p className="mt-0.5 text-xs text-foreground-lighter">
                          Employer rate limits honored across sites
                        </p>
                      </div>
                    </div>

                    <div className="jobs-check-row">
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground">What AI Apply sent</p>
                        <p className="text-foreground-light">
                          Backend-Staff-Northstar.pdf · Tailored cover letter · 4 verified answers
                        </p>
                      </div>
                      <span className="lb-tint-pill lb-tint-pill--sky">Auditable</span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => setSavedToLibrary((curr) => !curr)}
                        className="lb-btn lb-btn--primary lb-btn--sm"
                      >
                        <FileCheck2Icon className="size-3.5" aria-hidden="true" />
                        <span>
                          {savedToLibrary
                            ? 'Saved to answer library'
                            : 'Save reusable answer to library'}
                        </span>
                      </button>
                      <LandingLink
                        href={JOBS_PATHS.applyAI}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--ghost lb-btn--sm"
                      >
                        <span>Open AI Apply</span>
                      </LandingLink>
                    </div>

                    <LandingFeedbackBadge
                      className="w-full"
                      tone={savedToLibrary ? 'success' : 'info'}
                    >
                      {savedToLibrary
                        ? 'AI Apply learned this reusable answer for future matching forms.'
                        : 'Review everything sent in one inspector and save answers you want reused.'}
                    </LandingFeedbackBadge>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Live Role Tailor & Pipeline Stage */}
          <JobsLiveFeedbackStage signedIn={signedIn} onNavigate={onNavigate} />
        </div>
      </div>
    </section>
  );
}
