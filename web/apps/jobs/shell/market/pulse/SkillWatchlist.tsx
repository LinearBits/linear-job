import { useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { StarIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { DropdownHeader, FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { jobSearchPath } from '../marketPaths';
import { trackMarket } from '../marketAnalytics';
import { formatCount } from '../marketUi';
import type { PulseSkill } from './marketPulseApi';

const WATCH_LIMIT = 30;

const skillKey = (skill: string) => skill.trim().toLocaleLowerCase();

/** Skills starred on Market trends (`prefs.watchedSkills`), matched case-insensitively. */
export function useWatchedSkills() {
  const { prefs, update } = useJobsUiPrefs();
  const watched = prefs.watchedSkills;
  const keys = useMemo(() => new Set(watched.map(skillKey)), [watched]);
  const toggle = useCallback(
    (skill: string) =>
      update((prev) => {
        const key = skillKey(skill);
        const has = prev.watchedSkills.some((item) => skillKey(item) === key);
        return {
          ...prev,
          watchedSkills: has
            ? prev.watchedSkills.filter((item) => skillKey(item) !== key)
            : [...prev.watchedSkills, skill.trim()].slice(-WATCH_LIMIT),
        };
      }),
    [update],
  );
  const isWatched = useCallback((skill: string) => keys.has(skillKey(skill)), [keys]);
  return { watched, isWatched, toggle };
}

function Change({ delta }: { delta: number | null }) {
  if (delta === null) return <span className="text-ink3">—</span>;
  const rounded = Math.round(delta);
  return (
    <span
      className={cn(
        'font-semibold',
        rounded > 0 ? 'text-good' : rounded < 0 ? 'text-bad' : 'text-ink3',
      )}
    >
      {rounded > 0 ? '+' : rounded < 0 ? '−' : '±'}
      {formatCount(Math.abs(rounded))}
    </span>
  );
}

/**
 * "Watching (N)": the skills a seeker starred, each with its demand and change
 * in the pulse on screen ("—" when the skill isn't trending in this window)
 * and a Find jobs link filtered to it.
 */
export function SkillWatchlist({
  watched,
  skills,
  days,
  onRemove,
}: {
  watched: readonly string[];
  /** The pulse's trending skills; null while no pulse is on screen. */
  skills: readonly PulseSkill[] | null;
  days: number;
  onRemove: (skill: string) => void;
}) {
  const bySkill = useMemo(
    () => new Map((skills ?? []).map((entry) => [skillKey(entry.skill), entry])),
    [skills],
  );
  if (watched.length === 0) return null;
  const label = `Watching (${watched.length})`;
  return (
    <FilterDropdown
      label={label}
      icon={StarIcon}
      align="end"
      width={320}
      className="jobs-cmd-phone-icon"
    >
      {() => (
        <>
          <DropdownHeader title="Watched skills" />
          <ul aria-label="Watched skills" className="flex flex-col gap-px p-1.5">
            {watched.map((skill) => {
              const entry = bySkill.get(skillKey(skill));
              const name = skillLabel(skill);
              return (
                <li
                  key={skill}
                  className="jobs-row grid min-h-9 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg px-2 py-1 text-[length:var(--fs-xs,0.75rem)]"
                >
                  <Link
                    data-option
                    to={jobSearchPath({ skills: skill })}
                    onClick={() => trackMarket('drilldown_skill')}
                    aria-label={`Find ${name} jobs`}
                    className="min-w-0 truncate rounded-sm font-medium text-ink hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                  >
                    {name}
                  </Link>
                  {entry ? (
                    <span className="flex items-baseline gap-1.5 tabular-nums text-ink3">
                      {formatCount(entry.count)} {entry.count === 1 ? 'role' : 'roles'}
                      <Change delta={entry.delta} />
                    </span>
                  ) : (
                    <span className="text-ink3">
                      <span aria-hidden>—</span>
                      <span className="sr-only">Not trending in this window</span>
                    </span>
                  )}
                  <button
                    tabIndex={0}
                    type="button"
                    data-option
                    onClick={() => onRemove(skill)}
                    aria-label={`Stop watching ${name}`}
                    className="grid size-6 place-items-center rounded-md text-ink3 transition-colors hover:bg-panel hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                  >
                    <XIcon className="size-3.5" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-[var(--jobs-hairline)] px-3 py-2 text-[length:var(--fs-xs,0.75rem)] leading-relaxed text-ink3">
            Roles naming the skill in the last {days} days, ± vs. the {days} days before. Star a
            trending skill to add it.
          </p>
        </>
      )}
    </FilterDropdown>
  );
}
