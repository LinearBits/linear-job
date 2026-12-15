import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Star, TrendingDown, TrendingUp } from 'lucide-react';
import { useLiveTechSkills } from '@/content/techSkillsLive';
import { cn } from '@/lib/utils/cn';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { loadSkillVocabulary, skillEntryFor, skillLabel } from '@jobs/shell/jobs/data/skillSpans';
import { jobSearchPath, techEncyclopediaHref } from '../marketPaths';
import { trackMarket } from '../marketAnalytics';
import { CardEmpty, formatCount } from '../marketUi';
import type { PulseSkill } from './marketPulseApi';

/** Change in roles naming the skill against the previous window of the same length. */
function SkillDelta({ delta, days }: { delta: number | null; days: number }) {
  if (delta === null)
    return <span className="text-[length:var(--fs-xs,0.75rem)] text-ink3">—</span>;
  const rounded = Math.round(delta);
  const Icon = rounded > 0 ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 text-[length:var(--fs-xs,0.75rem)] font-semibold tabular-nums',
        rounded > 0 ? 'text-good' : rounded < 0 ? 'text-bad' : 'text-ink3',
      )}
    >
      {rounded === 0 ? null : <Icon className="size-3.5" aria-hidden />}
      {rounded > 0 ? '+' : rounded < 0 ? '−' : '±'}
      {formatCount(Math.abs(rounded))}
      <span className="sr-only"> roles versus the {days} days before</span>
    </span>
  );
}

/** "Learn" link into the Tech Encyclopedia, shown only when Learn has an entry. */
function EncyclopediaLink({ skill }: { skill: string }) {
  const entry = skillEntryFor(skill);
  if (!entry) return <span aria-hidden className="size-10 shrink-0 sm:size-6" />;
  return (
    <LearnLink
      href={techEncyclopediaHref(entry.id)}
      onClick={() => trackMarket('learn_skill')}
      aria-label={`Learn ${entry.name} in the Tech Encyclopedia`}
      className="inline-flex size-10 shrink-0 items-center justify-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] sm:size-6"
    >
      <BookOpen className="size-3.5" aria-hidden />
    </LearnLink>
  );
}

/** Star a skill onto the watchlist (`prefs.watchedSkills`). */
function WatchToggle({
  skill,
  watched,
  onToggle,
}: {
  skill: string;
  watched: boolean;
  onToggle: (skill: string) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={watched}
      aria-label={`Watch ${skillLabel(skill)}`}
      title={watched ? 'Stop watching' : 'Watch this skill'}
      onClick={() => onToggle(skill)}
      className={cn(
        'inline-flex size-10 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] sm:size-6',
        watched ? 'text-ink' : 'text-ink3 hover:text-ink',
      )}
    >
      <Star className={cn('size-3.5', watched && 'fill-current')} aria-hidden />
    </button>
  );
}

export function PulseSkills({
  skills,
  days,
  isWatched,
  onToggleWatch,
}: {
  skills: PulseSkill[];
  days: number;
  isWatched?: (skill: string) => boolean;
  onToggleWatch?: (skill: string) => void;
}) {
  // Learn's Tech Encyclopedia names each skill and backs its link; the shared
  // vocabulary loads once per tab, and only while the encyclopedia is open.
  const encyclopediaOpen = useFeatureFlag('tech');
  useEffect(() => {
    if (encyclopediaOpen) loadSkillVocabulary();
  }, [encyclopediaOpen]);
  useLiveTechSkills();

  if (skills.length === 0) {
    return (
      <CardEmpty
        title="No skill is trending yet"
        hint="No skill was named in at least 3 new roles in this window."
      />
    );
  }
  const max = Math.max(1, ...skills.map((skill) => skill.count));
  return (
    <ol className="grid grid-cols-[minmax(0,1fr)] gap-1 sm:gap-2.5">
      {skills.map((entry, index) => (
        <li key={entry.skill} className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden
            className="w-4 shrink-0 text-right text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3"
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <Link
                to={jobSearchPath({ skills: entry.skill })}
                onClick={() => trackMarket('drilldown_skill')}
                className="min-w-0 truncate rounded-sm text-[length:var(--fs-xs,0.75rem)] font-medium text-ink2 hover:text-ink hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              >
                {skillLabel(entry.skill)}
              </Link>
              <span className="flex shrink-0 items-baseline gap-2">
                <span className="text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3">
                  {formatCount(entry.count)} {entry.count === 1 ? 'role' : 'roles'}
                </span>
                <SkillDelta delta={entry.delta} days={days} />
              </span>
            </div>
            <div aria-hidden className="mt-1 h-1 overflow-hidden rounded-full bg-ink3/15">
              <span
                className="block h-full rounded-full bg-ink3/50"
                style={{ width: `${(entry.count / max) * 100}%` }}
              />
            </div>
          </div>
          {onToggleWatch ? (
            <WatchToggle
              skill={entry.skill}
              watched={isWatched?.(entry.skill) ?? false}
              onToggle={onToggleWatch}
            />
          ) : null}
          {encyclopediaOpen ? <EncyclopediaLink skill={entry.skill} /> : null}
        </li>
      ))}
    </ol>
  );
}
