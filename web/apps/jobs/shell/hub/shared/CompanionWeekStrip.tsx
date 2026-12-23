import { BellRingIcon, FlameIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { CompanionWeekStats } from './companionCapabilities';

const RING_RADIUS = 7.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function weekLabel({ weekApplied, weeklyGoal }: CompanionWeekStats): string {
  return weeklyGoal > 0 ? `${weekApplied} of ${weeklyGoal} this week` : `${weekApplied} this week`;
}

function streakLabel(streak: number): string {
  return streak > 0 ? `${streak}-day streak` : 'No streak yet';
}

function followUpLabel(due: number): string {
  if (due === 0) return 'No follow-ups due';
  return `${due} follow-up${due === 1 ? '' : 's'} due`;
}

/** The week in one line: "4 of 10 this week · 3-day streak · 2 follow-ups due". */
export function companionWeekSummary(stats: CompanionWeekStats): string {
  return [weekLabel(stats), streakLabel(stats.streak), followUpLabel(stats.followUpsDue)].join(
    ' · ',
  );
}

/** A hue chip that lights up when it has something to say and stays neutral at zero. */
function chipClass(lit: boolean): string {
  return cn(
    'inline-flex h-5 items-center gap-1 rounded-full px-1.5 font-semibold tabular-nums',
    lit
      ? 'bg-[color-mix(in_srgb,var(--jh)_16%,transparent)] text-[var(--jh-ink)]'
      : 'bg-panel2 text-ink3',
  );
}

/**
 * The Companion's week — applications against the weekly goal as a ring, the
 * day streak, and follow-ups due — from the extension's own activity log.
 */
export function CompanionWeekStrip({
  stats,
  className,
}: {
  stats: CompanionWeekStats;
  className?: string;
}) {
  const { weekApplied, weeklyGoal, appliedToday, streak, followUpsDue } = stats;
  const ratio = weeklyGoal > 0 ? Math.min(1, weekApplied / weeklyGoal) : 0;

  return (
    <div
      role="group"
      aria-label="Companion week"
      title={companionWeekSummary(stats)}
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[length:var(--fs-2xs)]',
        className,
      )}
    >
      <span data-hue="emerald" className="inline-flex items-center gap-1.5">
        <svg viewBox="0 0 20 20" className="size-5 shrink-0 -rotate-90" aria-hidden>
          <circle
            cx="10"
            cy="10"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="3"
            style={{ stroke: 'color-mix(in srgb, var(--jh) 20%, transparent)' }}
          />
          {ratio > 0 ? (
            <circle
              data-testid="companion-week-progress"
              cx="10"
              cy="10"
              r={RING_RADIUS}
              fill="none"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={`${ratio * RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
              style={{ stroke: 'var(--jh)' }}
            />
          ) : null}
        </svg>
        <span className="font-semibold tabular-nums text-ink">{weekLabel(stats)}</span>
        {appliedToday > 0 ? (
          <span className="tabular-nums text-ink3">+{appliedToday} today</span>
        ) : null}
      </span>
      <span data-hue="orange" className={chipClass(streak > 0)}>
        <FlameIcon
          className={cn('h-3 w-3', streak > 0 ? 'text-[var(--jh)]' : 'text-ink3')}
          aria-hidden
        />
        {streakLabel(streak)}
      </span>
      <span data-hue="amber" className={chipClass(followUpsDue > 0)}>
        <BellRingIcon
          className={cn('h-3 w-3', followUpsDue > 0 ? 'text-[var(--jh)]' : 'text-ink3')}
          aria-hidden
        />
        {followUpLabel(followUpsDue)}
      </span>
    </div>
  );
}
