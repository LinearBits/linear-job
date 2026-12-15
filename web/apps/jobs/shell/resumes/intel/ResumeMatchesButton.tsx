// Header button for the resume studio: "N matching jobs · best X%" with a
// popover of the top matches. Guest (local-…) resumes make zero server calls
// and get a skills-based browse CTA instead; server resumes read their matches
// through useResumeMatches, the poll the Matches panel uses.

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ArrowRight, Loader2, Target } from 'lucide-react';
import { useAnchoredPopover } from '@linearbits/shared/ui/useAnchoredPopover';
import { isGuestResumeId } from '@jobs/store/guestPersistence';
import { getMatchCount } from '@jobs/shell/jobs/data/jobsApi';
import { MatchRing, SkillChip, matchBand } from '@jobs/shell/hub/shared/hubUi';
import { SkillHoverProvider, SkillHoverZone } from '@jobs/shell/jobs/detail';
import { explainMatchScore } from '@jobs/shell/hub/job-search/matchExplain';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import { intelCtaClass } from './intelUi';
import { useResumeMatches } from '../matches/useResumeMatches';
import { searchPath } from '@jobs/jobsPaths';

export const RESUME_MATCH_FLOOR = 40;
const PANEL_WIDTH = 380;
const POPOVER_ROWS = 8;

export function ResumeMatchesButton({
  resumeId,
  mapping,
  onShowAll,
}: {
  resumeId: string;
  mapping: ResumeMapping;
  /** Opens the full ranked list (the editor's Matches panel). */
  onShowAll?: (() => void) | undefined;
}) {
  const guest = isGuestResumeId(resumeId);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const matches = useResumeMatches(guest ? null : resumeId);
  // Scoring that outlasted the poll window still reads as pending; opening the popover polls again.
  const phase = matches.phase === 'scoring' || matches.phase === 'slow' ? 'pending' : matches.phase;
  const rows = useMemo(
    () =>
      matches.rows.filter(({ match }) => match.score >= RESUME_MATCH_FLOOR).slice(0, POPOVER_ROWS),
    [matches.rows],
  );
  const [count, setCount] = useState<number | null>(null);

  const close = useCallback(() => setOpen(false), []);
  const { anchorRef, panelRef, pos, panelStyle } = useAnchoredPopover({
    open,
    onClose: close,
    align: 'right',
    placement: 'below',
    panelWidth: PANEL_WIDTH,
    gap: 6,
  });

  // The count shows only once scoring is done, so it is not read on every pending tick.
  const ready = !guest && matches.phase === 'ready';
  useEffect(() => {
    setCount(null);
    if (!ready) return;
    let alive = true;
    void getMatchCount(resumeId, RESUME_MATCH_FLOOR)
      .catch(() => null)
      .then((found) => {
        if (alive) setCount(found?.count ?? rows.length);
      });
    return () => {
      alive = false;
    };
  }, [ready, resumeId, rows.length]);

  const { phase: matchesPhase, retry } = matches;
  useEffect(() => {
    if (open && matchesPhase === 'slow') retry();
  }, [open, matchesPhase, retry]);

  const rawBest = rows[0]?.match.score;
  const best =
    rawBest != null && Number.isFinite(rawBest)
      ? Math.max(0, Math.min(100, Math.round(rawBest)))
      : null;
  const label = guest
    ? 'Browse matching jobs'
    : phase === 'ready'
      ? `${(count ?? 0).toLocaleString()} matching job${count === 1 ? '' : 's'}${
          best != null ? ` · best ${best}%` : ''
        }`
      : phase === 'pending' || phase === 'loading'
        ? 'Scoring résumé…'
        : 'Job matches';

  const topSkills = (mapping.skills ?? [])
    .slice()
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
    .slice(0, 5)
    .map((s) => s.name)
    .filter(Boolean);

  // Real links, so leaving an editor with unsaved changes asks first like any other link.
  // Following one leaves the default résumé as it is: only "Make default" changes it.
  const boardLink = (query: string) => ({
    to: searchPath(query),
    onClick: close,
  });

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className="jobs-stat jobs-stat--action resume-matches-pill"
      >
        {!guest && (phase === 'loading' || phase === 'pending') ? (
          <Loader2 className="jobs-stat__icon animate-spin" aria-hidden />
        ) : (
          <Target className="jobs-stat__icon" aria-hidden />
        )}
        {!guest && phase === 'ready' ? (
          <>
            <span className="jobs-stat__value">{(count ?? 0).toLocaleString()}</span>
            <span className="jobs-stat__label">
              {count === 1 ? 'job' : 'jobs'}
              {best != null ? ` · best ${best}%` : ''}
            </span>
          </>
        ) : (
          <span className="jobs-stat__label">
            {guest ? 'Matching jobs' : phase === 'unavailable' ? 'Job matches' : 'Scoring…'}
          </span>
        )}
      </button>

      {open &&
        pos &&
        panelStyle &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label="Jobs matching this résumé"
            style={panelStyle}
            className="fixed z-[200] flex flex-col overflow-hidden rounded-xl border border-edge bg-panel shadow-theme-xl animate-auth-popover-in"
          >
            <div className="shrink-0 border-b border-edge px-3 py-2.5">
              <p className="text-[length:var(--fs-sm)] font-semibold tracking-[-0.01em] text-ink">
                Jobs matching this résumé
              </p>
              <p className="mt-0.5 text-[length:var(--fs-xs)] text-ink3">
                {guest
                  ? 'Based on the skills on this résumé'
                  : `Scored at ${RESUME_MATCH_FLOOR}%+ across the whole board`}
              </p>
            </div>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-2.5">
              {guest ? (
                <>
                  {topSkills.length > 0 && (
                    <SkillHoverProvider>
                      <SkillHoverZone className="flex flex-wrap gap-1">
                        {topSkills.map((name) => (
                          <SkillChip key={name} name={name} />
                        ))}
                      </SkillHoverZone>
                    </SkillHoverProvider>
                  )}
                  <p className="text-[length:var(--fs-2xs)] text-ink3">
                    Sign in to score this résumé against every job on the board.
                  </p>
                  <Link
                    {...boardLink(
                      topSkills.length > 0
                        ? `?skills=${encodeURIComponent(
                            topSkills.map((s) => s.toLowerCase()).join(','),
                          )}`
                        : '',
                    )}
                    className={intelCtaClass}
                  >
                    Browse jobs with these skills
                    <ArrowRight className="h-3 w-3" aria-hidden />
                  </Link>
                </>
              ) : phase === 'loading' || phase === 'pending' ? (
                <>
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-2" aria-hidden>
                      <div className="h-9 w-9 animate-pulse rounded-full bg-panel2" />
                      <div className="flex-1 space-y-1">
                        <div className="h-2.5 w-3/4 animate-pulse rounded bg-panel2" />
                        <div className="h-2.5 w-1/2 animate-pulse rounded bg-panel2" />
                      </div>
                    </div>
                  ))}
                  <p className="text-[length:var(--fs-2xs)] text-ink3">
                    Scoring runs in the background — results appear here as soon as the board
                    finishes.
                  </p>
                </>
              ) : phase === 'unavailable' ? (
                <>
                  <p className="text-[length:var(--fs-2xs)] text-ink3">
                    Matching is unavailable right now. You can still browse the board.
                  </p>
                  <Link {...boardLink('')} className={intelCtaClass}>
                    Open the jobs board
                    <ArrowRight className="h-3 w-3" aria-hidden />
                  </Link>
                </>
              ) : rows.length === 0 ? (
                <>
                  <p className="text-[length:var(--fs-2xs)] text-ink3">
                    No {RESUME_MATCH_FLOOR}%+ matches yet — new jobs land daily, and improving your
                    skills section raises scores.
                  </p>
                  <Link {...boardLink('')} className={intelCtaClass}>
                    Open the jobs board
                    <ArrowRight className="h-3 w-3" aria-hidden />
                  </Link>
                </>
              ) : (
                <>
                  {rows.map(({ job, match }) => {
                    const why = explainMatchScore(match).lines[0];
                    return (
                      <Link
                        key={job.id}
                        {...boardLink(`?job=${encodeURIComponent(job.id)}`)}
                        className="flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-[var(--jobs-muted-fill)]"
                      >
                        <MatchRing score={match.score} size={36} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[length:var(--fs-xs)] font-medium text-ink">
                            {job.title}
                          </span>
                          <span className="block truncate text-[length:var(--fs-2xs)] text-ink3">
                            {[job.companyName, matchBand(match.score).verdict, why]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {onShowAll ? (
                      <button
                        type="button"
                        onClick={() => {
                          close();
                          onShowAll();
                        }}
                        className={intelCtaClass}
                      >
                        See all matches
                        <ArrowRight className="h-3 w-3" aria-hidden />
                      </button>
                    ) : null}
                    <Link
                      {...boardLink(`?matchFloor=${RESUME_MATCH_FLOOR}`)}
                      className={intelCtaClass}
                    >
                      Open the board at {RESUME_MATCH_FLOOR}%+
                      <ArrowRight className="h-3 w-3" aria-hidden />
                    </Link>
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
