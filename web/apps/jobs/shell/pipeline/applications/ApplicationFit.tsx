import { useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { CheckIcon, ChevronDownIcon, PlusIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import type { ApplicationPosting } from './useApplicationPosting';

type Fit = NonNullable<Application['fit']>;

function fitTone(score: number): 'good' | 'ok' | 'warn' | 'low' {
  return score >= 75 ? 'good' : score >= 55 ? 'ok' : score >= 35 ? 'warn' : 'low';
}

/** The same words the Job Companion shows for the score. */
function fitVerdict(score: number): string {
  return score >= 75
    ? 'Strong match'
    : score >= 55
      ? 'Good match'
      : score >= 35
        ? 'Partial match'
        : 'Low match';
}

/** Match against the selected résumé, or the main résumé when none is selected. */
export function FitBadge({ fit, className }: { fit: Fit | undefined; className?: string }) {
  if (!fit) return null;
  const total = fit.matchedSkills.length + fit.missingSkills.length;
  const skills = total ? ` · ${fit.matchedSkills.length} of ${total} skills` : '';
  return (
    <span
      className={cn('ad-fit-badge', className)}
      data-tone={fitTone(fit.score)}
      title={`${fitVerdict(fit.score)}${skills}`}
    >
      {Math.round(fit.score)}%<span className="sr-only"> résumé match</span>
    </span>
  );
}

function SkillList({
  label,
  skills,
  matched = false,
}: {
  label: string;
  skills: string[];
  matched?: boolean;
}) {
  if (skills.length === 0) return null;
  const Icon = matched ? CheckIcon : PlusIcon;
  return (
    <div className="ad-fit__skills">
      <h4>{label}</h4>
      <ul>
        {skills.map((skill) => (
          <li key={skill} data-matched={matched || undefined}>
            <Icon aria-hidden />
            {skillLabel(skill)}
          </li>
        ))}
      </ul>
    </div>
  );
}

const PREVIEW_LENGTH = 420;

/** The opening lines, cut at a line break or a word. */
function preview(text: string): string {
  const head = text.slice(0, PREVIEW_LENGTH);
  const line = head.lastIndexOf('\n');
  const end = line > PREVIEW_LENGTH / 2 ? line : head.lastIndexOf(' ');
  return `${head.slice(0, end > 0 ? end : PREVIEW_LENGTH).trimEnd()}…`;
}

/** The résumé match and the saved job description, so the reader can decide how to apply. */
export function ApplicationJobBrief({ posting }: { posting: ApplicationPosting }) {
  const { app, loading, retry } = posting;
  const [open, setOpen] = useState(false);
  const description = (app.capturedDescription ?? '').replace(/\n\s*\n+/g, '\n').trim();
  const fit = app.fit;
  if (!fit && !description && !loading && !retry && !app.jobId && !app.submittedRunId) return null;
  const params = new URLSearchParams({ panel: 'matches', application: app.id });
  if (app.resumeId) params.set('resume', app.resumeId);
  if (app.resumeVariantId) params.set('variant', app.resumeVariantId);
  const matchHref = `${JOBS_PATHS.resumes}?${params}`;
  const total = fit ? fit.matchedSkills.length + fit.missingSkills.length : 0;
  const long = description.length > PREVIEW_LENGTH;
  return (
    <div className="ad-brief">
      {app.submittedRunId ? (
        <Link
          to={`${JOBS_PATHS.applyAI}?run=${encodeURIComponent(app.submittedRunId)}`}
          className="jobs-btn-soft"
        >
          View submission and receipt
        </Link>
      ) : null}
      {fit ? (
        <div className="ad-fit">
          <div className="ad-fit__head">
            <span
              className="ad-fit__ring"
              data-tone={fitTone(fit.score)}
              style={{ '--fit': `${Math.round(fit.score)}%` } as CSSProperties}
              role="img"
              aria-label={`Résumé match ${Math.round(fit.score)}%`}
            >
              <span aria-hidden>{Math.round(fit.score)}%</span>
            </span>
            <span className="min-w-0">
              <strong>{fitVerdict(fit.score)}</strong>
              <span>
                {total
                  ? `You have ${fit.matchedSkills.length} of ${total} skills in this posting`
                  : 'Scored on role and experience'}
              </span>
            </span>
            <Link to={matchHref} className="ad-fit__resume">
              Compare skills
            </Link>
          </div>
          <SkillList label="Matched skills" skills={fit.matchedSkills} matched />
          <SkillList label="Missing from your résumé" skills={fit.missingSkills} />
        </div>
      ) : null}
      {description ? (
        <div className="ad-jd">
          <h4>Job description</h4>
          {!fit && (
            <Link to={matchHref} className="ad-fit__resume">
              Compare skills
            </Link>
          )}
          <p>{open || !long ? description : preview(description)}</p>
          {long ? (
            <button
              tabIndex={0}
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? 'Show less' : 'Read the full description'}
              <ChevronDownIcon className={cn(open && 'rotate-180')} aria-hidden />
            </button>
          ) : null}
        </div>
      ) : retry ? (
        <JobsInlineError message="Could not load the job description." onRetry={retry} />
      ) : loading ? (
        <p role="status" className="text-[length:var(--fs-xs)] text-ink3">
          Loading the job description…
        </p>
      ) : null}
    </div>
  );
}
