import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookmarkCheck,
  BookmarkPlus,
  Briefcase,
  Loader2,
  RefreshCw,
  Target,
  Wand2,
} from 'lucide-react';
import { Notice, Skeleton } from '@linearbits/design/components';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { MlBadge } from '@linearbits/design/components/MlBadge';
import { track } from '@/lib/analytics/track';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { searchJobPath } from '@jobs/jobsPaths';
import { createApplication, type ResumeJobMatchRow } from '@jobs/shell/jobs/data/jobsApi';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { SkillHoverProvider, SkillHoverZone } from '@jobs/shell/jobs/detail';
import { explainMatchScore } from '@jobs/shell/hub/job-search/matchExplain';
import {
  CompanyAvatar,
  MatchChip,
  MatchRing,
  SkillChip,
  matchBand,
} from '@jobs/shell/hub/shared/hubUi';
import { customizeResume } from '../data/resumesApi';
import { notifyResumeVariantSaved } from '../data/resumeVariantSaved';
import { MATCHES_LIMIT, useResumeMatches } from './useResumeMatches';

/** A match at or above this reads as "strong" in the summary. */
const STRONG_MATCH = 65;

/** The 0–100 fit every surface on this panel shows, so the ring, meter and stats agree. */
function fitOf(score: number | null | undefined): number {
  const n = Number(score);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0;
}
const ML_TITLE =
  'Fit estimated by a LinearBits model from skill overlap and posting similarity — an estimate, not a verdict';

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
  const why = explainMatchScore(match).lines[0];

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
        {/* The verdict rides on the ring's colour and name; ML is said once, in the summary. */}
        <span className="shrink-0" title={matchBand(fit).verdict}>
          <MatchRing score={fit} size={34} />
        </span>
      </div>
      <div className="resume-match-card__body">
        {why ? (
          <p className="line-clamp-2 text-[length:var(--fs-2xs)] text-ink2" title={why}>
            {why}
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
            type="button"
            onClick={() => void tailor()}
            disabled={!canWrite || state.busy !== null}
            className="jobs-btn-hue rstudio-mini"
          >
            {state.busy === 'tailor' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Wand2 className="h-3.5 w-3.5" aria-hidden />
            )}
            Tailor
          </button>
          {state.saved ? (
            <span className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] font-medium text-good">
              <BookmarkCheck className="h-3 w-3" aria-hidden />
              In tracker
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void save()}
              disabled={!canWrite || state.busy !== null}
              className="jobs-btn-soft rstudio-mini"
            >
              {state.busy === 'save' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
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
  const strong = fits.filter((fit) => fit >= STRONG_MATCH).length;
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
          <p className="resume-matches-summary__label">
            Average fit <MlBadge title={ML_TITLE} />
          </p>
          <p className="resume-matches-summary__hint">Across the top {rows.length} open roles</p>
        </div>
      </div>
      <dl className="resume-matches-summary__stats">
        <div>
          <dt>Strong {STRONG_MATCH}%+</dt>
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
            <Target className="h-3.5 w-3.5" aria-hidden />
            Skills these roles ask for that the résumé lacks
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

/**
 * The editor's Matches panel: the open tech roles that fit the open résumé
 * best, ranked across the whole catalog, each a game card with a one-click
 * tailored version and save (`?panel=matches` opens the editor on it).
 */
export function ResumeMatchesPanel({
  resumeId,
  title,
  isAnonymous,
  canWrite,
  onOpenTailored,
}: {
  resumeId: string;
  title: string;
  /** Guests (and on-device drafts) see the sign-in pitch instead of a lookup. */
  isAnonymous: boolean;
  canWrite: boolean;
  onOpenTailored: (id: string) => void;
}) {
  if (isAnonymous) {
    return (
      <div className="resume-panel">
        <ProductAuthGate
          variant="pipeline"
          icon={<Target className="h-6 w-6" strokeWidth={1.5} />}
          eyebrow="Matches"
          title="Sign in to see the roles your résumé fits"
          lede="Your drafts stay on this device. Sign in to rank every open tech role by how well your résumé fits it."
          headingLevel="h2"
        />
      </div>
    );
  }
  return (
    <div className="resume-panel resume-matches-panel">
      <MatchesBody
        key={resumeId}
        resumeId={resumeId}
        title={title}
        canWrite={canWrite}
        onOpenTailored={onOpenTailored}
      />
    </div>
  );
}

function MatchesBody({
  resumeId,
  title,
  canWrite,
  onOpenTailored,
}: {
  resumeId: string;
  title: string;
  canWrite: boolean;
  onOpenTailored: (id: string) => void;
}) {
  const { phase, rows, retry } = useResumeMatches(resumeId);

  // Viewing matches never changes the default résumé Search, Home and AI Apply
  // rank against: only "Make default" in the library does.
  if (phase === 'loading' || phase === 'scoring') {
    return (
      <div className="flex flex-col gap-2" role="status">
        <p className="text-[length:var(--fs-xs)] text-ink3">
          {phase === 'scoring'
            ? 'Scoring this résumé against every open tech role — results appear as soon as it finishes.'
            : 'Loading matches…'}
        </p>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>
    );
  }
  if (phase === 'unavailable' || phase === 'slow') {
    return (
      <Notice
        title={phase === 'slow' ? 'Still scoring this résumé' : 'Matching is unavailable right now'}
        description={
          phase === 'slow'
            ? 'Scoring is taking longer than usual. Check again in a moment.'
            : 'We couldn’t reach the match service. Your résumé is safe — try again.'
        }
        actions={
          <button type="button" onClick={retry} className="jobs-btn-soft">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Check again
          </button>
        }
      />
    );
  }
  if (rows.length === 0) {
    return (
      <JobsEmptyState
        art="target"
        title="No matching roles yet"
        hint="New tech roles land daily. A fuller skills section raises every score — save your edits, then check again."
        actions={
          <button type="button" onClick={retry} className="jobs-btn-soft">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Check again
          </button>
        }
      />
    );
  }
  return (
    <SkillHoverProvider>
      <SkillHoverZone className="flex flex-col gap-3">
        <MatchSummary rows={rows} title={title} />
        <div>
          <h3 className="resume-matches-summary__eyebrow">
            <Briefcase className="h-3.5 w-3.5" aria-hidden />
            Best-fit roles · top {Math.min(rows.length, MATCHES_LIMIT)}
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
      </SkillHoverZone>
    </SkillHoverProvider>
  );
}
