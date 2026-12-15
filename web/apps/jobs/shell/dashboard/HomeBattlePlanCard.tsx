import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ExternalLink, Flame, Rocket, Target } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { getDailyBattlePlan, type DailyBattlePlan } from '@jobs/shell/jobs/data/featuresApi';
import { employmentTypeLabel } from '@jobs/shell/jobs/data/jobLabels';
import { useAdoptAccountGoal } from '@jobs/shell/dashboard/useWeeklyGoal';

function PlanAction({
  label,
  path,
  externalUrl,
  className,
}: {
  label: string;
  path?: string | undefined;
  externalUrl?: string | undefined;
  className: string;
}) {
  if (externalUrl) {
    return (
      <a href={externalUrl} target="_blank" rel="noopener noreferrer" className={className}>
        {label}
        <ExternalLink className="size-3" aria-hidden />
      </a>
    );
  }
  if (!path) return null;
  return (
    <Link to={path} className={className}>
      {label}
      <ArrowRight className="size-3" aria-hidden />
    </Link>
  );
}

/**
 * Daily Battle Plan & Fast-Hire Strategy Playbooks for signed-in job seekers.
 * Surfaces today's highest-leverage sprint tasks (follow-ups due, applied roles
 * without outreach, stale saved leads, weekly goal gap) alongside collapsible
 * fast-hire strategy playbooks that launch directly into filtered searches or CRM.
 */
export function HomeBattlePlanCard({ signedIn }: { signedIn: boolean }) {
  const [plan, setPlan] = useState<DailyBattlePlan | null>(null);
  useAdoptAccountGoal(plan?.weeklyGoal);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    void getDailyBattlePlan()
      .then((res) => {
        if (active && res) setPlan(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [signedIn]);

  if (!signedIn || !plan) return null;

  const pct =
    plan.weeklyGoal > 0
      ? Math.min(100, Math.round((plan.appliedThisWeek / plan.weeklyGoal) * 100))
      : 0;

  return (
    <section
      aria-labelledby="jobs-battle-plan-title"
      className="jobs-card grid gap-3 p-3.5 text-[length:var(--fs-xs)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-edge bg-panel2 text-warn">
            <Flame className="size-3.5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h3
              id="jobs-battle-plan-title"
              className="text-[13.5px] font-semibold tracking-[-0.01em] text-ink"
            >
              Today’s battle plan
            </h3>
            <p className="truncate text-ink3">
              {plan.activeTracks.length > 0
                ? `Active tracks: ${plan.activeTracks.map(employmentTypeLabel).join(' · ')}`
                : 'Prioritized moves to get interviews faster'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-edge bg-panel2 px-2.5 py-1 font-medium tabular-nums text-ink2"
            title="Synced weekly application goal across Web and Job Companion"
          >
            <Target className="size-3 text-good" aria-hidden />
            {plan.appliedThisWeek}/{plan.weeklyGoal} this week ({pct}%)
          </span>
          {plan.appliedToday > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-good/15 px-2 py-1 font-medium tabular-nums text-good">
              <CheckCircle2 className="size-3" aria-hidden />
              {plan.appliedToday} today
            </span>
          ) : null}
        </div>
      </div>

      {plan.sprintTasks.length > 0 ? (
        <ul
          aria-label="Today's sprint tasks"
          className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3"
        >
          {plan.sprintTasks.slice(0, 6).map((task) => (
            <li
              key={task.id}
              className="flex flex-col justify-between gap-2 rounded-lg border border-edge bg-panel2/40 p-2.5"
            >
              <div className="grid gap-0.5">
                <div className="flex items-start justify-between gap-1.5">
                  <span className="font-semibold leading-snug text-ink">{task.title}</span>
                  {task.priority === 1 ? (
                    <span className="shrink-0 rounded-full bg-warn/15 px-1.5 py-0.5 text-[10px] font-semibold text-warn">
                      Now
                    </span>
                  ) : null}
                </div>
                <p className="leading-4 text-ink3">{task.detail}</p>
              </div>
              <PlanAction
                label={task.actionLabel}
                path={task.actionPath}
                externalUrl={task.externalUrl}
                className="inline-flex items-center gap-1 self-start font-medium text-accent hover:underline"
              />
            </li>
          ))}
        </ul>
      ) : null}

      {plan.playbooks.length > 0 ? (
        <details className="rounded-lg border border-[var(--jobs-hairline)] bg-panel2/25">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-semibold text-ink [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-1.5">
              <Rocket className="size-3.5 text-ink3" aria-hidden />
              Fast-hire playbooks ({plan.playbooks.length} proven tracks)
            </span>
            <span className="font-normal text-ink3">
              Contract, part-time, &lt;24h fresh, bypass ATS
            </span>
          </summary>
          <div className="grid gap-2 border-t border-[var(--jobs-hairline)] p-3 sm:grid-cols-2 xl:grid-cols-3">
            {plan.playbooks.map((pb) => (
              <article
                key={pb.id}
                className="flex flex-col justify-between gap-2 rounded-lg border border-edge bg-panel p-2.5"
              >
                <div className="grid gap-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <h4 className="font-semibold text-ink">{pb.title}</h4>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold',
                        pb.tag === 'Fastest'
                          ? 'bg-warn/15 text-warn'
                          : 'bg-[var(--jobs-muted-fill)] text-ink2',
                      )}
                    >
                      {pb.tag}
                    </span>
                  </div>
                  <p className="text-ink3">{pb.whyItWorks}</p>
                  <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-[11px] text-ink2">
                    {pb.steps.slice(0, 3).map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ul>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] pt-2">
                  <span className="truncate text-[11px] text-ink3">
                    {(pb.jobTypes ?? []).map(employmentTypeLabel).join(' · ')}
                  </span>
                  <PlanAction
                    label={pb.actionLabel}
                    path={pb.actionPath}
                    externalUrl={pb.externalUrl}
                    className="inline-flex shrink-0 items-center gap-1 font-semibold text-accent hover:underline"
                  />
                </div>
              </article>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}
