import type { ReactNode } from 'react';
import { ArrowRightIcon } from 'lucide-react';
import { PIPELINE_STAGES } from '@jobs/shell/hub/applications/pipelineMeta';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';

export function FirstRunPanel({ actions }: { actions: ReactNode }) {
  return (
    <section
      aria-label="Get started with the tracker"
      className="jobs-card grid justify-items-center px-4 py-8 sm:py-12"
    >
      <JobsEmptyState
        art="board"
        title="Track your first application"
        hint="Paste a job link or enter a recruiter lead. Keep notes, contacts and follow-ups with the role as it moves through your pipeline."
        actions={actions}
      />
      <ol
        aria-label="Application stages"
        className="mt-3 hidden flex-wrap items-center justify-center gap-3 border-t border-edge pt-5 text-[12px] font-medium text-ink2 sm:flex"
      >
        {PIPELINE_STAGES.filter((stage) => stage.id !== 'closed').map((stage, index) => (
          <li key={stage.id} className="flex items-center gap-3">
            {index > 0 ? <ArrowRightIcon className="size-3.5 text-ink3" aria-hidden /> : null}
            {stage.label}
          </li>
        ))}
      </ol>
    </section>
  );
}
