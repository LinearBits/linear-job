import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowRightIcon,
  CalendarCheck2Icon,
  ChevronDownIcon,
  ExternalLinkIcon,
  TargetIcon,
} from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { cn } from '@/lib/utils/cn';
import { getDailyBattlePlan } from '@jobs/shell/jobs/data/featuresApi';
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
  if (externalUrl && isSafeHttpUrl(externalUrl)) {
    return (
      <a href={externalUrl} target="_blank" rel="noopener noreferrer" className={className}>
        {label}
        <ExternalLinkIcon className="size-3" aria-hidden />
      </a>
    );
  }
  if (!path?.startsWith('/jobs/')) return null;
  return (
    <Link to={path} className={className}>
      {label}
      <ArrowRightIcon className="size-3" aria-hidden />
    </Link>
  );
}

/**
 * Daily Battle Plan & Fast-Hire Strategy Playbooks for signed-in job seekers.
 * Surfaces today's highest-leverage sprint tasks (applied roles without outreach,
 * stale saved leads, weekly goal gap) alongside collapsible
 * fast-hire strategy playbooks that launch directly into filtered searches or CRM.
 */
export function HomeBattlePlanCard({
  signedIn,
  version = 0,
}: {
  signedIn: boolean;
  /** Changes when Home reads its data again. */
  version?: number;
}) {
  const { queryClient } = useAppRuntime();
  const gate = useFeatureGate();
  const planQuery = useQuery(
    {
      queryKey: ['jobs', 'dailyBattlePlan'],
      enabled: signedIn,
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => {
        const plan = await getDailyBattlePlan();
        if (!plan) throw new Error('Daily plan unavailable');
        return plan;
      },
    },
    queryClient,
  );
  const { refetch } = planQuery;
  // The plan stays on screen while Home reads again, and when that read fails.
  const readVersion = useRef(version);
  useEffect(() => {
    if (readVersion.current === version) return;
    readVersion.current = version;
    if (signedIn) void refetch();
  }, [refetch, signedIn, version]);
  const plan = signedIn ? (planQuery.data ?? null) : null;
  const ui = useAdoptAccountGoal(plan?.weeklyGoal);

  if (!signedIn || !plan) return null;
  const available = ({ actionPath }: { actionPath?: string }) => {
    if (!actionPath) return true;
    const [path, query] = actionPath.split('?');
    if (path === JOBS_PATHS.interviews) return gate(['jobs_interviews']);
    if (
      path === JOBS_PATHS.search &&
      new URLSearchParams(query).get('applicationChannel') === 'email'
    )
      return gate(['jobs_inbox']);
    return true;
  };
  // Home lists the follow-ups themselves above this card.
  const tasks = (plan.sprintTasks ?? []).filter(
    (task) => task.category !== 'follow_up' && available(task),
  );
  const playbooks = (plan.playbooks ?? []).filter(available);
  if (!tasks.length && !playbooks.length && !plan.appliedToday) return null;

  const goal = ui.effectiveGoal > 0 ? ui.effectiveGoal : plan.weeklyGoal;
  const pct = goal > 0 ? Math.min(100, Math.round((plan.appliedThisWeek / goal) * 100)) : 0;

  return (
    <section
      aria-labelledby="jobs-battle-plan-title"
      className="jobs-card grid gap-3 border-border-default bg-surface-100 p-3.5 text-[length:var(--fs-xs)]"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CalendarCheck2Icon className="size-4 text-foreground-lighter" aria-hidden />
          <h3 id="jobs-battle-plan-title" className="heading-default text-foreground">
            Next steps
          </h3>
          {plan.activeTracks?.length > 0 && (
            <span className="text-ink3">
              {plan.activeTracks.map(employmentTypeLabel).join(' · ')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums text-ink2">
          {plan.appliedToday > 0 && (
            <span className="text-[var(--good-text)]">{plan.appliedToday} sent today</span>
          )}
          {goal > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <TargetIcon className="size-3.5 text-ink3" aria-hidden />
              {plan.appliedThisWeek}/{goal} this week ({pct}%)
            </span>
          )}
        </div>
      </header>

      {tasks.length > 0 ? (
        <ul
          aria-label="Suggested actions"
          className="grid divide-y divide-border-muted border-t border-border-default"
        >
          {tasks.slice(0, 6).map((task) => (
            <li
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 last:pb-0"
            >
              <div className="grid min-w-0 flex-[1_1_15rem] gap-0.5">
                <span className="font-medium text-ink">{task.title}</span>
                <p className="text-ink3">
                  {task.id === 'fresh-24h-apply' && goal > 0
                    ? `${plan.appliedThisWeek} of ${goal} applications sent this week (${Math.max(0, goal - plan.appliedThisWeek)} to go). Check employer sites for openings that fit your goals.`
                    : task.detail}
                </p>
              </div>
              <PlanAction
                label={task.actionLabel}
                path={task.actionPath}
                externalUrl={task.externalUrl}
                className="jobs-card__link"
              />
            </li>
          ))}
        </ul>
      ) : null}

      {playbooks.length > 0 ? (
        <details className="group border-t border-border-default">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 pt-3 font-medium text-foreground-light hover:text-foreground [&::-webkit-details-marker]:hidden">
            Search strategies ({playbooks.length})
            <ChevronDownIcon
              className="size-3.5 text-foreground-lighter group-open:rotate-180"
              aria-hidden
            />
          </summary>
          <div className="grid gap-2 pt-3 sm:grid-cols-2 xl:grid-cols-3">
            {playbooks.map((pb) => (
              <article
                key={pb.id}
                className="flex flex-col justify-between gap-2 rounded-lg border border-border-default bg-surface-100 p-2.5"
              >
                <div className="grid gap-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <h4 className="font-semibold text-ink">{pb.title}</h4>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                        pb.tag === 'Fastest'
                          ? 'bg-warn/15 text-warn'
                          : 'bg-[var(--jobs-muted-fill)] text-ink2',
                      )}
                    >
                      {pb.tag}
                    </span>
                  </div>
                  <p className="text-ink3">{pb.whyItWorks}</p>
                  <ul className="grid list-disc gap-0.5 pl-4 text-[length:var(--fs-xs)] text-ink2">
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
