import type { ReactNode } from 'react';
import { ArrowRightLeftIcon, BellRingIcon, Link2Icon, type LucideIcon } from 'lucide-react';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { BoardPreview } from './PipelineBoard';

const FIRST_RUN_STEPS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Link2Icon,
    title: 'Save a role',
    body: 'Save from Search, or paste a link from any careers site.',
  },
  {
    icon: ArrowRightLeftIcon,
    title: 'Move it as you hear back',
    body: 'Drag cards from Saved to Offer, or press Shift and an arrow key.',
  },
  {
    icon: BellRingIcon,
    title: 'Never drop a thread',
    body: 'Notes, contacts, follow-ups, and replies stay with each card.',
  },
];

export function FirstRunPanel({ actions }: { actions: ReactNode }) {
  return (
    <div className="grid gap-3">
      <section
        aria-label="Get started with the tracker"
        className="jobs-card grid min-w-0 items-center gap-2 p-3 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] md:p-4"
      >
        <JobsEmptyState
          art="board"
          title="Track your first application"
          hint="Save a role from Search, or paste a link from any careers site, and track it from saved to offer."
          actions={actions}
          className="py-4"
        />
        <ol className="grid divide-y divide-[var(--jobs-hairline)] md:border-l md:border-[var(--jobs-hairline)] md:pl-4">
          {FIRST_RUN_STEPS.map((step) => {
            const StepIcon = step.icon;
            return (
              <li key={step.title} className="flex items-start gap-2.5 py-2.5">
                <StepIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold tracking-[-0.01em] text-ink">
                    {step.title}
                  </span>
                  <span className="block text-[length:var(--fs-xs)] leading-5 text-ink3">
                    {step.body}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      </section>
      <BoardPreview />
    </div>
  );
}
