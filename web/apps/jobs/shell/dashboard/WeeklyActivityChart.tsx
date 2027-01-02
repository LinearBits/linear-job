import type { ActivityWeek } from './jobsHomeModel';

const AXIS_EVERY = 4;

function shortDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Each column is a rolling 7×24 h window, so it is named by the day it ends. */
function weekRange(week: ActivityWeek): string {
  return `7 days to ${shortDate(week.end)}`;
}

/**
 * Applications sent per week against the weekly goal: one column per rolling
 * week, a goal rule across the plot, values on the latest and busiest weeks.
 */
export function WeeklyActivityChart({
  weeks,
  goal,
}: {
  weeks: readonly ActivityWeek[];
  goal: number;
}) {
  const last = weeks.length - 1;
  const max = Math.max(goal, 1, ...weeks.map((week) => week.applied));
  const peak = weeks.reduce(
    (best, week, index) => (week.applied > (weeks[best]?.applied ?? 0) ? index : best),
    last,
  );
  const atGoal = weeks.filter((week) => week.applied >= goal).length;
  const columns = { gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` };

  return (
    <figure className="grid gap-1">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[length:var(--fs-xs)] text-ink3">
        <span className="font-medium">Applications per week</span>
        <span className="flex items-center gap-2.5 tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-0 w-3 border-t border-dashed border-ink3" />
            Goal {goal}
          </span>
          <span>
            {atGoal} of {weeks.length} weeks at goal
          </span>
        </span>
      </figcaption>
      <div className="pt-3.5">
        <div className="relative h-16 border-b border-[var(--jobs-hairline)]">
          <span
            aria-hidden
            data-testid="activity-goal-line"
            className="pointer-events-none absolute inset-x-0 z-[1] h-0 border-t border-dashed border-ink3"
            style={{ bottom: `${(goal / max) * 100}%` }}
          />
          <ol
            aria-label={`Applications sent in each of the last ${weeks.length} weeks`}
            className="absolute inset-0 grid gap-0.5"
            style={columns}
          >
            {weeks.map((week, index) => {
              const labeled = index === last || (index === peak && week.applied > 0);
              const range = weekRange(week);
              return (
                <li
                  key={week.end}
                  title={`${range}: ${week.applied} sent`}
                  className="relative flex items-end justify-center"
                >
                  <span
                    aria-hidden
                    className="relative w-full max-w-6 rounded-t-sm bg-accent"
                    style={{ height: `${(week.applied / max) * 100}%` }}
                  >
                    {labeled ? (
                      <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 text-[12px] font-medium leading-none tabular-nums text-ink2">
                        {week.applied}
                      </span>
                    ) : null}
                  </span>
                  <span className="sr-only">
                    {index === last ? 'This week' : range}: {week.applied} sent
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <div aria-hidden className="grid text-[12px] leading-4 text-ink3" style={columns}>
        {weeks.map((week, index) => (
          <span
            key={week.end}
            className={
              index === last
                ? 'justify-self-end whitespace-nowrap'
                : index === 0
                  ? 'justify-self-start whitespace-nowrap'
                  : 'justify-self-center whitespace-nowrap'
            }
          >
            {index === last
              ? 'This week'
              : index % AXIS_EVERY === 0 && last - index >= 2
                ? shortDate(week.end)
                : ''}
          </span>
        ))}
      </div>
      <details className="mt-1.5 rounded-lg border border-edge px-2.5">
        <summary className="min-h-9 cursor-pointer rounded-md py-2 text-[length:var(--fs-xs)] font-semibold leading-5 text-ink2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          View weekly counts
        </summary>
        <div className="overflow-x-auto">
          <table className="mb-2 w-full border-collapse text-start text-[length:var(--fs-xs)] text-ink2">
            <caption className="sr-only">Weekly application totals and goal status</caption>
            <thead className="text-ink3">
              <tr>
                <th scope="col" className="p-1 text-start font-medium">
                  Week ending
                </th>
                <th scope="col" className="p-1 text-end font-medium">
                  Sent
                </th>
                <th scope="col" className="p-1 text-end font-medium">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {weeks
                .slice()
                .reverse()
                .map((week) => (
                  <tr key={week.end} className="border-t border-[var(--jobs-hairline)]">
                    <th scope="row" className="p-1 text-start font-medium">
                      {shortDate(week.end)}
                    </th>
                    <td className="p-1 text-end tabular-nums">{week.applied}</td>
                    <td className="p-1 text-end">
                      {week.applied >= goal ? 'Goal met' : 'Below goal'}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
