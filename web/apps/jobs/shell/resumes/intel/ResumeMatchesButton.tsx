import { useCallback, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ArrowRight, Loader2, Target } from 'lucide-react';
import { useAnchoredPopover } from '@linearbits/shared/ui/useAnchoredPopover';
import { MatchRing, SkillChip } from '@jobs/shell/hub/shared/hubUi';
import { SkillHoverProvider, SkillHoverZone } from '@jobs/shell/jobs/detail';
import { searchJobPath, searchPath } from '@jobs/jobsPaths';
import type { ResumeMapping } from '../data/resumesApi';
import type { StudioMatches } from '../matches/useResumeMatches';
import { intelCtaClass } from './intelUi';

export function ResumeMatchesButton({
  guest,
  matches,
  mapping,
  onShowAll,
}: {
  guest: boolean;
  matches: StudioMatches;
  mapping: ResumeMapping;
  onShowAll: () => void;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const { rows, phase } = matches;
  const best = rows[0]?.match.score;
  const preview = guest || (phase === 'ready' && best != null);
  const close = useCallback(() => setOpen(false), []);
  const { anchorRef, panelRef, pos, panelStyle } = useAnchoredPopover({
    open: preview && open,
    onClose: close,
    align: 'right',
    placement: 'below',
    panelWidth: 350,
    gap: 6,
  });

  const label = guest
    ? 'Matching jobs'
    : phase === 'loading'
      ? 'Ranking jobs…'
      : best != null
        ? `${rows.length} ${rows.length === 1 ? 'job' : 'jobs'} · best ${best}%`
        : 'Job matches';

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-expanded={preview ? open : undefined}
        aria-haspopup={preview ? 'dialog' : undefined}
        aria-controls={preview && open ? panelId : undefined}
        aria-label={guest ? 'Browse matching jobs' : label}
        onClick={() => (preview ? setOpen((v) => !v) : onShowAll())}
        className="jobs-stat jobs-stat--action resume-matches-pill"
      >
        {!guest && phase === 'loading' ? (
          <Loader2 className="jobs-stat__icon animate-spin" aria-hidden />
        ) : (
          <Target className="jobs-stat__icon" aria-hidden />
        )}
        <span className="jobs-stat__label">{label}</span>
      </button>

      {preview &&
        open &&
        pos &&
        panelStyle &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label={guest ? 'Browse by skill' : 'LLM job matches'}
            style={panelStyle}
            className="fixed z-[200] flex flex-col gap-2 overflow-y-auto overscroll-contain rounded-xl border border-edge bg-panel p-3 shadow-theme-xl animate-auth-popover-in"
          >
            {guest ? (
              <BrowseSkills mapping={mapping} close={close} />
            ) : (
              <>
                <p className="text-[length:var(--fs-sm)] font-semibold text-ink">LLM job matches</p>
                {rows.slice(0, 4).map(({ job, match }) => (
                  <Link
                    key={job.id}
                    to={searchJobPath(job.id)}
                    onClick={close}
                    className="flex items-center gap-2 rounded-md p-1 hover:bg-panel2"
                  >
                    <MatchRing score={match.score} size={32} />
                    <div className="min-w-0">
                      <p className="truncate text-[length:var(--fs-xs)] font-medium text-ink">
                        {job.title}
                      </p>
                      <p className="truncate text-[length:var(--fs-2xs)] text-ink3">
                        {job.companyName}
                      </p>
                    </div>
                  </Link>
                ))}
                <button
                  type="button"
                  className={intelCtaClass}
                  onClick={() => {
                    close();
                    onShowAll();
                  }}
                >
                  See all matches <ArrowRight className="h-3 w-3" aria-hidden />
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

function BrowseSkills({ mapping, close }: { mapping: ResumeMapping; close: () => void }) {
  const skills = [
    ...new Set(
      [...(mapping.skills ?? [])]
        .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
        .map((s) => s.name.trim())
        .filter(Boolean),
    ),
  ].slice(0, 5);
  const query = skills.length
    ? `?skills=${encodeURIComponent(skills.join(',').toLowerCase())}`
    : '';
  return (
    <>
      <p className="text-[length:var(--fs-sm)] font-semibold text-ink">Browse by skill</p>
      {skills.length > 0 && (
        <SkillHoverProvider>
          <SkillHoverZone className="flex flex-wrap gap-1">
            {skills.map((name) => (
              <SkillChip key={name} name={name} />
            ))}
          </SkillHoverZone>
        </SkillHoverProvider>
      )}
      <p className="text-[length:var(--fs-xs)] text-ink3">
        Sign in to rank recent openings with your LLM.
      </p>
      <Link to={searchPath(query)} onClick={close} className={intelCtaClass}>
        {skills.length ? 'Browse jobs with these skills' : 'Browse jobs'}
        <ArrowRight className="h-3 w-3" aria-hidden />
      </Link>
    </>
  );
}
