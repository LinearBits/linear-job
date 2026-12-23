import { MinusIcon, PlusIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
/** A quiet icon button on Home cards. */
export const quietButtonClass =
  'rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

const WEEKLY_GOAL_MIN = 1;
const WEEKLY_GOAL_MAX = 50;

/** The weekly goal: a thin meter (green once met) with quiet − / + steppers. */
export function WeeklyGoal({
  applied,
  goal,
  onChange,
}: {
  applied: number;
  goal: number;
  /** Null shows the goal without its steppers (an impersonated session). */
  onChange: ((goal: number) => void) | null;
}) {
  const pct = Math.min(100, Math.round((applied / Math.max(1, goal)) * 100));
  const stepClass = cn(
    quietButtonClass,
    'grid size-6 place-items-center aria-disabled:pointer-events-none aria-disabled:opacity-35',
  );
  const atMin = goal <= WEEKLY_GOAL_MIN;
  const atMax = goal >= WEEKLY_GOAL_MAX;
  return (
    <div className="flex min-w-[13rem] flex-1 items-center gap-2.5">
      <span className="shrink-0 text-[length:var(--fs-xs)] font-medium text-ink3">Weekly goal</span>
      <div
        role="progressbar"
        aria-label="Applications this week against your weekly goal"
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={Math.min(applied, goal)}
        aria-valuetext={`${applied} of ${goal} sent this week`}
        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-panel2"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-150',
            applied >= goal ? 'bg-good' : 'bg-accent',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span
        aria-live="polite"
        className="shrink-0 text-[length:var(--fs-xs)] font-medium tabular-nums text-ink"
      >
        <span aria-hidden>
          {applied}/{goal}
        </span>
        <span className="sr-only">
          {applied} of {goal} sent this week
        </span>
      </span>
      {onChange ? (
        <div className="-mr-1 flex items-center">
          <button
            tabIndex={0}
            type="button"
            onClick={() => {
              if (!atMin) onChange(goal - 1);
            }}
            aria-label="Decrease weekly goal"
            aria-disabled={atMin}
            title={atMin ? `The goal is at least ${WEEKLY_GOAL_MIN} a week` : undefined}
            className={stepClass}
          >
            <MinusIcon className="h-3 w-3" aria-hidden />
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={() => {
              if (!atMax) onChange(goal + 1);
            }}
            aria-label="Increase weekly goal"
            aria-disabled={atMax}
            title={atMax ? `The goal tops out at ${WEEKLY_GOAL_MAX} a week` : undefined}
            className={stepClass}
          >
            <PlusIcon className="h-3 w-3" aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  );
}
