import { Link } from 'react-router-dom';
import {
  CheckIcon,
  FileTextIcon,
  KanbanSquareIcon,
  PenToolIcon,
  SearchIcon,
  SettingsIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { isSetupStepDone, type SetupStatus, type SetupStep } from './onboardingApi';

const QUICK_LINKS = [
  {
    to: JOBS_PATHS.resumes,
    label: 'Résumés',
    hint: 'Upload, tailor and export',
    icon: FileTextIcon,
  },
  { to: JOBS_PATHS.search, label: 'Find jobs', hint: 'Search and save roles', icon: SearchIcon },
  {
    to: JOBS_PATHS.applyProfile,
    label: 'Writing Kit',
    hint: 'Profile, answers and letters',
    icon: PenToolIcon,
  },
  {
    to: JOBS_PATHS.pipeline,
    label: 'Pipeline',
    hint: 'Track every application',
    icon: KanbanSquareIcon,
  },
  {
    to: JOBS_PATHS.settings,
    label: 'Settings',
    hint: 'AI keys, alerts and email',
    icon: SettingsIcon,
  },
] as const;

export const STEP_LABELS: Readonly<Record<SetupStep, string>> = {
  resume: 'Add your résumé',
  preferences: 'Say what you’re looking for',
  vault: 'Answer the form basics',
  matching: 'Set up AI Apply',
  companion: 'Connect Job Companion',
  kit: 'Make your first kit',
};

/**
 * The side rail: progress, each step's state at a glance, and the places a
 * new candidate goes next. `steps` are the steps shown; `total` counts only
 * the ones that are not optional on this browser.
 */
export function SetupRail({
  status,
  steps,
  optional,
  next,
  skipped,
  done,
  total,
}: {
  status: SetupStatus;
  steps: readonly SetupStep[];
  optional: (step: SetupStep) => boolean;
  next: SetupStep | undefined;
  skipped: ReadonlySet<SetupStep>;
  done: number;
  total: number;
}) {
  return (
    <aside className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-3">
      <section
        aria-labelledby="get-started-progress"
        className="jobs-card flex flex-col gap-2.5 border-border-default bg-surface-100 p-3.5"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="get-started-progress" className="heading-meta text-foreground-lighter">
            Your setup
          </h2>
          <span className="text-[12px] tabular-nums text-ink3">
            {done}/{total}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-valuetext={`${done} of ${total} steps done`}
          className="jobs-meter"
        >
          <span
            className="transition-[width] motion-reduce:transition-none"
            style={{ width: `${total ? (done / total) * 100 : 100}%` }}
          />
        </div>
        <ul aria-label="Setup steps" className="flex flex-col gap-1.5">
          {steps.map((step) => {
            const state = isSetupStepDone(status, step)
              ? 'done'
              : step === next
                ? 'next'
                : skipped.has(step)
                  ? 'skipped'
                  : 'todo';
            return (
              <li
                key={step}
                className={cn(
                  'flex min-w-0 items-center gap-2 text-[length:var(--fs-xs)]',
                  state === 'done' ? 'text-ink3' : 'text-ink',
                  state === 'next' && 'font-medium',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'grid size-4 shrink-0 place-items-center rounded-full',
                    state === 'done'
                      ? 'bg-[var(--jh)] text-[var(--jh-on)]'
                      : state === 'next'
                        ? 'border-2 border-[var(--jh)]'
                        : 'border border-edge',
                  )}
                >
                  {state === 'done' ? <CheckIcon className="size-2.5" /> : null}
                </span>
                <span className="min-w-0 flex-1 truncate">{STEP_LABELS[step]}</span>
                <span className="shrink-0 text-[12px] font-normal text-ink3">
                  {state === 'done'
                    ? 'Done'
                    : state === 'next'
                      ? 'Next'
                      : state === 'skipped'
                        ? 'Skipped'
                        : optional(step)
                          ? 'Optional'
                          : ''}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <nav
        aria-label="Quick launch workspace tools"
        data-testid="get-started-quick-launch"
        className="jobs-card flex flex-col p-1.5"
      >
        <p className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-ink3">Jump to</p>
        {QUICK_LINKS.map((link) => {
          const Icon = link.icon;
          return (
            <Link
              key={link.to}
              to={link.to}
              className="flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[length:var(--fs-xs)] font-medium text-ink">
                  {link.label}
                </span>
                <span className="block truncate text-[12px] text-ink3">{link.hint}</span>
              </span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
