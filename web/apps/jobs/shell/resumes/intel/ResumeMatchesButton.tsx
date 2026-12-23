import { Loader2Icon, TargetIcon } from 'lucide-react';
import type { StudioMatches } from '../matches/useResumeMatches';

/** Every shortcut leads to the same panel. Only its explicit ranking action calls the LLM. */
export function ResumeMatchesButton({
  guest,
  matches: { rows, phase },
  active,
  onClick,
}: {
  guest: boolean;
  matches: StudioMatches;
  active: boolean;
  onClick: () => void;
}) {
  const best = rows[0]?.match.score;
  const label = guest
    ? 'Browse by skill'
    : phase === 'loading'
      ? 'Ranking jobs…'
      : best != null
        ? `${rows.length} ${rows.length === 1 ? 'job' : 'jobs'} · best ${best}%`
        : 'Job matches';
  return (
    <button
      tabIndex={0}
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={onClick}
      className="jobs-stat jobs-stat--action resume-matches-pill"
    >
      {phase === 'loading' ? (
        <Loader2Icon className="jobs-stat__icon animate-spin" aria-hidden />
      ) : (
        <TargetIcon className="jobs-stat__icon" aria-hidden />
      )}
      <span className="jobs-stat__label">{label}</span>
    </button>
  );
}
