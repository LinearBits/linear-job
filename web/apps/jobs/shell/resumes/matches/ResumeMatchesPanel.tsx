import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRightIcon,
  BookmarkCheckIcon,
  BookmarkPlusIcon,
  BriefcaseIcon,
  Loader2Icon,
  RefreshCwIcon,
  TargetIcon,
  Wand2Icon,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { track } from '@/lib/analytics/track';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { searchJobPath, searchPath } from '@jobs/jobsPaths';
import { createApplication, type ResumeJobMatchRow } from '@jobs/shell/jobs/data/jobsApi';
import { STRONG_FIT_SCORE } from '@jobs/shell/jobs/data/fitThresholds';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { SkillHoverProvider, SkillHoverZone } from '@jobs/shell/jobs/detail';
import {
  CompanyAvatar,
  MatchChip,
  MatchRing,
  SkillChip,
  matchBand,
} from '@jobs/shell/hub/shared/hubUi';
import { explainMatchScore } from '@jobs/shell/hub/job-search/matchExplain';
import { customizeResume, type ResumeSkill } from '../data/resumesApi';
import { notifyResumeVariantSaved } from '../data/resumeVariantSaved';
import type { StudioMatches } from './useResumeMatches';

/** The 0–100 fit every surface on this panel shows, so the ring, meter and stats agree. */
function fitOf(score: number | null | undefined): number {
  const n = Number(score);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0;
}
type RowState = { busy: 'save' | 'tailor' | null; saved: boolean; note: string; error: boolean };
const IDLE: RowState = { busy: null, saved: false, note: '', error: false };

/** One open role as a flat card: the fit ring up top, the skills it hits and misses, two moves. */
function MatchCard({
  row,
  resumeId,
  canWrite,
  onOpenTailored,
}: {
  row: ResumeJobMatchRow;
  resumeId: string;
  canWrite: boolean;
  onOpenTailored: () => void;
}) {
  const { job, match } = row;
  const matched = match.matchedSkills ?? [];
  const missing = match.missingSkills ?? [];
  const [state, setState] = useState<RowState>(IDLE);
  const explanation = useMemo(() => explainMatchScore(match), [match]);
  const why = match.summary || match.whyItFits;

  const save = async () => {
    setState((s) => ({ ...s, busy: 'save', note: '', error: false }));
    const res = await createApplication(job.id);
    if (res.ok || res.status === 409) {
      track('jobs_job_save', { signed_in: 'yes' });
      setState({ busy: null, saved: true, note: '', error: false });
      return;
    }
    setState({ busy: null, saved: false, note: res.error, error: true });
  };

  const tailor = async () => {
    setState((s) => ({ ...s, busy: 'tailor', note: '', error: false }));
    const focus = [job.title, job.department].filter(Boolean).join(' ').toLowerCase();
    const res = await customizeResume(resumeId, {
      focus: focus || job.title.toLowerCase(),
      targetRole: job.title,
      mode: 'rules',
      save: true,
      label: `${job.companyName} — ${job.title}`,
      jobId: job.id,
      jobTitle: job.title,
      jobCompany: job.companyName,
    });
    if (res.ok) {
      track('jobs_resume_tailor', { signed_in: 'yes' });
      if (res.result.variant) notifyResumeVariantSaved(resumeId, res.result.variant);
    }
    setState((s) => ({
      ...s,
      busy: null,
      note: res.ok ? 'Tailored version saved.' : res.error,
      error: !res.ok,
    }));
  };

  const fit = fitOf(match.score);
  return (
    <li className="resume-match-card">
      <div className="resume-match-card__hero">
        <CompanyAvatar
          name={job.companyName}
          logoUrl={job.companyLogoUrl}
          slug={job.companySlug}
          className="h-9 w-9"
        />
        <div className="min-w-0 flex-1">
          <Link to={searchJobPath(job.id)} className="resume-match-card__title">
            {job.title}
          </Link>
          <p className="truncate text-[length:var(--fs-2xs)] text-ink3">
            {[
              job.companyName,
              job.roleCategory ? roleLabel(job.roleCategory) : '',
              job.remote ? 'Remote' : job.location,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <span
          className="shrink-0"
          title={`${matchBand(fit).verdict}${explanation.lines.length ? ` — ${explanation.lines.join(' · ')}` : ''}`}
        >
          <MatchRing score={fit} size={34} />
        </span>
      </div>
      <div className="resume-match-card__body">
        {why ? (
          <p className="text-xs leading-relaxed text-ink2 [overflow-wrap:anywhere]">{why}</p>
        ) : null}
        {explanation.lines.length > 0 ? (
          <p data-testid="match-breakdown-summary" className="text-[11px] leading-4 text-ink3">
            {explanation.lines.slice(0, 3).join(' · ')}
          </p>
        ) : null}
        {matched.length > 0 || missing.length > 0 ? (
          <div className="flex flex-wrap gap-1" aria-label="Skills">
            {matched.slice(0, 6).map((s) => (
              <SkillChip key={`m-${s}`} name={s} />
            ))}
            {missing.slice(0, 4).map((s) => (
              <SkillChip key={`g-${s}`} name={s} missing />
            ))}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            tabIndex={0}
            type="button"
            onClick={() => void tailor()}
            disabled={!canWrite || state.busy !== null}
            className="jobs-btn-hue rstudio-mini"
          >
            {state.busy === 'tailor' ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Wand2Icon className="h-3.5 w-3.5" aria-hidden />
            )}
            Tailor
          </button>
          {state.saved ? (
            <span className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] font-medium text-good">
              <BookmarkCheckIcon className="h-3 w-3" aria-hidden />
              In tracker
            </span>
          ) : (
            <button
              tabIndex={0}
              type="button"
              onClick={() => void save()}
              disabled={!canWrite || state.busy !== null}
              className="jobs-btn-soft rstudio-mini"
            >
              {state.busy === 'save' ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <BookmarkPlusIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              Save to tracker
            </button>
          )}
          <span
            role={state.error ? 'alert' : 'status'}
            className={
              state.error
                ? 'text-[length:var(--fs-2xs)] text-bad'
                : 'text-[length:var(--fs-2xs)] text-good'
            }
          >
            {state.note}
            {!state.error && state.note ? (
              <button
                tabIndex={0}
                type="button"
                onClick={onOpenTailored}
                className="ml-1 font-medium text-ink underline underline-offset-2"
              >
                Open
              </button>
            ) : null}
          </span>
        </div>
      </div>
    </li>
  );
}

function MatchSummary({ rows, title }: { rows: ResumeJobMatchRow[]; title: string }) {
  const fits = rows.map((r) => fitOf(r.match.score));
  const average = Math.round(fits.reduce((sum, fit) => sum + fit, 0) / Math.max(1, fits.length));
  const strong = fits.filter((fit) => fit >= STRONG_FIT_SCORE).length;
  const best = rows.reduce<ResumeJobMatchRow | null>(
    (top, r) => (top === null || fitOf(r.match.score) > fitOf(top.match.score) ? r : top),
    null,
  );
  const gaps = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { match } of rows)
      for (const skill of match.missingSkills ?? [])
        counts.set(skill, (counts.get(skill) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
  }, [rows]);

  return (
    <section className="resume-matches-summary" aria-label={`How “${title}” fits`}>
      <div className="resume-matches-summary__hero">
        <MatchRing score={average} size={56} />
        <div className="min-w-0">
          <p className="resume-matches-summary__label">Average fit</p>
          <p className="resume-matches-summary__hint">
            Your LLM reviewed {rows.length} recent {rows.length === 1 ? 'opening' : 'openings'}
          </p>
        </div>
      </div>
      <dl className="resume-matches-summary__stats">
        <div>
          <dt>Strong {STRONG_FIT_SCORE}%+</dt>
          <dd>
            {strong} of {rows.length}
          </dd>
        </div>
        {best ? (
          <div className="min-w-0">
            <dt>Best</dt>
            <dd
              className="flex min-w-0 items-center gap-1.5"
              title={`${best.job.title} · ${best.job.companyName}`}
            >
              <MatchChip score={fitOf(best.match.score)} />
              <span className="min-w-0 truncate">{best.job.companyName}</span>
            </dd>
          </div>
        ) : null}
      </dl>
      {gaps.length > 0 ? (
        <div className="resume-matches-summary__gaps">
          <p className="resume-matches-summary__eyebrow">
            <TargetIcon className="h-3.5 w-3.5" aria-hidden />
            Skills to check
          </p>
          <ul className="flex flex-wrap gap-x-2.5 gap-y-1.5">
            {gaps.map(([skill, count]) => (
              <li key={skill} className="inline-flex items-center gap-1">
                <SkillChip name={skill} missing />
                <span className="text-[length:var(--fs-2xs)] text-ink3">
                  {count} {count === 1 ? 'role' : 'roles'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

interface Props {
  resumeId: string;
  skills: readonly ResumeSkill[];
  title: string;
  isAnonymous: boolean;
  canWrite: boolean;
  matches: StudioMatches;
  onConnectAi: () => void;
  onSave: () => Promise<boolean>;
  onOpenTailored: (id: string) => void;
}

export function ResumeMatchesPanel(props: Props) {
  if (props.isAnonymous) {
    const labels = new Map<string, string>();
    for (const { name } of [...props.skills].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))) {
      const skill = name.trim();
      if (skill && !labels.has(skill.toLowerCase())) labels.set(skill.toLowerCase(), skill);
      if (labels.size === 5) break;
    }
    const query = labels.size ? `?skills=${encodeURIComponent([...labels.keys()].join(','))}` : '';
    return (
      <section className="resume-panel flex flex-col gap-3">
        <h3 className="text-sm font-semibold text-ink">
          {labels.size ? 'Browse by skill' : 'Explore openings'}
        </h3>
        {labels.size > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {[...labels].map(([key, name]) => (
              <li key={key}>
                <Link
                  className="jobs-btn-soft"
                  to={searchPath(`?skills=${encodeURIComponent(key)}`)}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link to={searchPath(query)} className="jobs-btn-hue">
          {labels.size ? 'Browse jobs with these skills' : 'Browse jobs'}
          <ArrowRightIcon className="size-4" aria-hidden />
        </Link>
        <div className="border-t border-edge pt-3 text-xs leading-relaxed text-ink2">
          <p>
            Your draft stays on this device. Sign in to save résumés and score pasted job
            descriptions.
          </p>
          <button
            tabIndex={0}
            type="button"
            onClick={() => openAuthDialog({ source: 'jobs-resume-matches' })}
            className="jobs-btn-soft mt-3"
          >
            Sign in
          </button>
        </div>
      </section>
    );
  }
  return (
    <div className="resume-panel resume-matches-panel">
      <MatchesBody key={props.resumeId} {...props} />
    </div>
  );
}

function MatchesBody({
  resumeId,
  title,
  matches,
  canWrite,
  onOpenTailored,
  onSave,
  onConnectAi,
}: Props) {
  const { phase, rows, rank, message } = matches;
  const [saveStep, setSaveStep] = useState<'idle' | 'saving' | 'saved'>('idle');
  // Use the handler for the newly committed version, never the one from before the save.
  useEffect(() => {
    if (saveStep !== 'saved') return;
    setSaveStep('idle');
    if (phase === 'idle') rank();
  }, [saveStep, phase, rank]);

  const saveAndRank = async () => {
    setSaveStep('saving');
    const saved = await onSave().catch(() => false);
    setSaveStep(saved ? 'saved' : 'idle');
  };
  if (phase === 'loading' && !rows.length) {
    return (
      <div className="flex flex-col gap-2" role="status">
        <p className="text-[length:var(--fs-xs)] text-ink3">Ranking recent jobs with your LLM…</p>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>
    );
  }
  if (phase === 'idle' || phase === 'dirty') {
    return (
      <JobsEmptyState
        compact
        art="target"
        title="Save changes first"
        hint="Central catalog ranking is retired in Zero-Crawl mode. Save this draft, then score pasted job descriptions or open postings with Job Companion."
        actions={
          phase === 'dirty' ? (
            <button
              tabIndex={0}
              type="button"
              disabled={saveStep !== 'idle'}
              onClick={saveAndRank}
              className="jobs-btn-hue"
            >
              <TargetIcon className="h-3.5 w-3.5" aria-hidden />
              {saveStep !== 'idle' ? 'Saving…' : 'Save draft'}
            </button>
          ) : (
            <Link to={searchPath('')} className="jobs-btn-hue">
              Find jobs
              <ArrowRightIcon className="size-4" aria-hidden />
            </Link>
          )
        }
      />
    );
  }
  const retry = (
    <button
      tabIndex={0}
      type="button"
      onClick={rank}
      disabled={phase === 'loading'}
      className="jobs-btn-soft"
    >
      <RefreshCwIcon
        className={phase === 'loading' ? 'size-3.5 animate-spin' : 'size-3.5'}
        aria-hidden
      />
      {phase === 'loading'
        ? 'Updating matches…'
        : phase === 'ready'
          ? 'Check for new jobs'
          : 'Try again'}
    </button>
  );
  if (phase === 'connect') {
    return (
      <JobsEmptyState
        compact
        art="target"
        title="Connect your AI provider"
        hint="Choose a provider for your résumé, then try ranking again."
        actions={
          <>
            <button tabIndex={0} type="button" onClick={onConnectAi} className="jobs-btn-hue">
              Connect provider
            </button>
            {retry}
          </>
        }
      />
    );
  }
  if (!rows.length) {
    if (phase === 'ready') {
      return (
        <JobsEmptyState
          compact
          art="target"
          role="status"
          title="Central ranking is retired"
          hint={
            message ??
            'In Zero-Crawl mode, score your résumé against a pasted job description or open a live posting with Job Companion.'
          }
          actions={
            <Link to={searchPath('')} className="jobs-btn-hue">
              Find jobs
              <ArrowRightIcon className="size-4" aria-hidden />
            </Link>
          }
        />
      );
    }
    return (
      <JobsEmptyState
        compact
        art="target"
        role={phase === 'error' ? 'alert' : 'status'}
        title="Ranking unavailable"
        hint={message ?? 'Try again or score a pasted job description instead.'}
        actions={retry}
      />
    );
  }
  return (
    <SkillHoverProvider>
      <SkillHoverZone className="flex flex-col gap-3">
        {phase === 'error' && (
          <p role="alert" className="text-xs text-ink2">
            Couldn’t refresh. Showing your last matches for this résumé.
          </p>
        )}
        {phase === 'loading' && (
          <p role="status" className="text-xs text-ink2">
            Updating matches…
          </p>
        )}
        <MatchSummary rows={rows} title={title} />
        <div>
          <h3 className="resume-matches-summary__eyebrow">
            <BriefcaseIcon className="h-3.5 w-3.5" aria-hidden />
            Ranked by fit
          </h3>
          <ol className="resume-match-list">
            {rows.map((row) => (
              <MatchCard
                key={row.job.id}
                row={row}
                resumeId={resumeId}
                canWrite={canWrite}
                onOpenTailored={() => onOpenTailored(resumeId)}
              />
            ))}
          </ol>
        </div>
        {retry}
      </SkillHoverZone>
    </SkillHoverProvider>
  );
}
