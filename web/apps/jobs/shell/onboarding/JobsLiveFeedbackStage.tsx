import { useState, type MouseEvent } from 'react';
import { ArrowRightIcon, CheckIcon, SparklesIcon, TargetIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { LandingFeedbackBadge, LandingLink } from '@/shell/landing/LandingPrimitives';
import type { LandingNavigate } from '@/shell/landing/landingNav';
import { JOBS_PATHS } from '@jobs/jobsPaths';

const DEMO_ROLES = [
  {
    id: 'backend',
    company: 'Northstar Cloud',
    title: 'Senior Backend Engineer',
    location: 'Remote · $175k–$210k',
    skills: ['Go', 'PostgreSQL', 'gRPC', 'Distributed Systems'],
    baseMatch: 75,
    tailoredMatch: 94,
    interviewNote: 'System Architecture & API Reliability Mock',
  },
  {
    id: 'platform',
    company: 'Meridian Data',
    title: 'Staff Full-Stack Engineer',
    location: 'Hybrid · New York',
    skills: ['TypeScript', 'React', 'SQL', 'System Design'],
    baseMatch: 71,
    tailoredMatch: 92,
    interviewNote: 'Product & Technical Deep-Dive Mock',
  },
] as const;

const STAGES = ['Saved', 'Applied', 'Interview'] as const;

export function JobsLiveFeedbackStage({
  signedIn,
  onNavigate,
}: {
  readonly signedIn: boolean;
  readonly onNavigate: LandingNavigate;
}) {
  const [roleIdx, setRoleIdx] = useState(0);
  const [tailored, setTailored] = useState(false);
  const [stageIdx, setStageIdx] = useState(0);

  const role = DEMO_ROLES[roleIdx] ?? DEMO_ROLES[0];
  const stage = STAGES[stageIdx] ?? 'Saved';
  const match = tailored ? role.tailoredMatch : role.baseMatch;

  return (
    <div className="lb-stage" data-testid="jobs-live-feedback-stage">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-muted bg-surface-75 px-4 py-3">
        <div className="flex gap-1.5" role="group" aria-label="Sample target roles">
          {DEMO_ROLES.map((item, idx) => (
            <button
              tabIndex={0}
              key={item.id}
              type="button"
              aria-pressed={idx === roleIdx}
              onClick={() => {
                setRoleIdx(idx);
                setTailored(false);
                setStageIdx(0);
              }}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                idx === roleIdx
                  ? 'border-border-default bg-surface-100 font-semibold text-foreground'
                  : 'border-transparent text-foreground-light hover:text-foreground',
              )}
            >
              {item.company}
            </button>
          ))}
        </div>
        <span className="lb-tint-pill lb-tint-pill--emerald font-semibold tabular-nums">
          <TargetIcon className="size-3" aria-hidden="true" />
          {match}% fit
        </span>
      </div>

      <div className="flex flex-1 flex-col justify-between gap-4 p-4 sm:p-5">
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-foreground">{role.title}</h3>
              <p className="text-xs text-foreground-light">
                {role.company} · {role.location}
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
                    ? 'border-border-brand bg-surface-100 font-medium text-foreground'
                    : 'border-border-muted bg-surface-75 text-foreground-light',
                )}
              >
                {tailored && <CheckIcon className="size-3 text-accent" aria-hidden="true" />}
                {skill}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-1.5" aria-label="Pipeline progression">
            {STAGES.map((label, idx) => (
              <div
                key={label}
                className={cn(
                  'rounded-md border px-2.5 py-2 text-center text-xs font-medium',
                  idx <= stageIdx
                    ? 'border-border-brand bg-surface-100 font-semibold text-foreground'
                    : 'border-border-muted bg-surface-75 text-foreground-lighter',
                )}
              >
                {label}
              </div>
            ))}
          </div>

          <div className="jobs-check-row">
            <div className="min-w-0">
              <p className="font-semibold text-foreground">Role kit readiness</p>
              <p className="text-foreground-light">
                {tailored
                  ? 'Tailored résumé, cover letter & prep checklist synced'
                  : 'Base résumé attached · ready to tailor for this JD'}
              </p>
            </div>
            <span
              className={
                tailored ? 'lb-tint-pill lb-tint-pill--emerald' : 'lb-tint-pill lb-tint-pill--sky'
              }
            >
              {tailored ? 'Tailored' : 'Draft'}
            </span>
          </div>

          <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-center">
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
              onClick={() => setStageIdx((curr) => (curr + 1) % STAGES.length)}
              className="lb-btn lb-btn--ghost lb-btn--sm max-sm:min-h-11"
            >
              {stage === 'Interview' ? 'Reset stage' : `Advance to ${STAGES[stageIdx + 1]}`}
            </button>
          </div>

          <LandingFeedbackBadge
            className="w-full"
            tone={tailored || stageIdx > 0 ? 'success' : 'info'}
          >
            {stage === 'Interview'
              ? `Interview stage active — ${role.interviewNote} queued in Jobs Interviews.`
              : tailored
                ? `Tailored bullets raised role match to ${role.tailoredMatch}% and drafted your cover letter.`
                : 'Try tailoring a résumé or moving this sample role through the pipeline.'}
          </LandingFeedbackBadge>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-muted pt-3 text-xs">
          <LandingLink
            href={JOBS_PATHS.mockInterviews}
            onNavigate={onNavigate}
            className="font-medium text-foreground-light hover:text-foreground"
          >
            Rehearse in Mock Interviews
          </LandingLink>
          <LandingLink
            href={signedIn ? JOBS_PATHS.pipeline : JOBS_PATHS.search}
            onNavigate={(href: string, event?: MouseEvent<HTMLAnchorElement>) =>
              onNavigate(href, event)
            }
            className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
          >
            {signedIn ? 'Open Pipeline' : 'Browse companies'}
            <ArrowRightIcon className="size-3.5" aria-hidden="true" />
          </LandingLink>
        </div>
      </div>
    </div>
  );
}
