import { FilePlus2Icon } from 'lucide-react';
import { EMPLOYER_JOB_TEMPLATES } from './employerIntelligence';

/**
 * Compact starter-template strip inside the new-role editor so an employer who
 * clicked "Post a role" can still prefill from a role template in one click.
 */
export function EmployerJobTemplateBar({ onSelect }: { onSelect: (templateId: string) => void }) {
  return (
    <div
      data-testid="employer-job-template-bar"
      className="flex flex-wrap items-center gap-1.5 rounded-theme border border-[var(--jobs-hairline)] bg-panel px-3 py-2"
    >
      <span className="mr-1 text-[length:var(--fs-xs)] font-medium text-ink3">
        Prefill from template:
      </span>
      {EMPLOYER_JOB_TEMPLATES.map((template) => (
        <button
          tabIndex={0}
          key={template.id}
          type="button"
          onClick={() => onSelect(template.id)}
          title={template.summary}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2 py-1 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:border-edge2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <FilePlus2Icon className="size-3 shrink-0 text-ink3" aria-hidden />
          {template.name}
        </button>
      ))}
    </div>
  );
}
