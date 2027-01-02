import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { GitMergeIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { PipelineDialog } from '../PipelineDialog';
import { applicationCompany, applicationTitle } from './applicationText';
import type {
  ApplicationConflict,
  ConflictChoice,
  ConflictField,
  ConflictResolver,
} from './applicationConflict';

const FIELD_LABELS: Partial<Record<ConflictField, string>> = {
  status: 'Stage',
  archived: 'Archive',
  notes: 'Notes',
  tags: 'Tags',
  priority: 'Priority',
  nextAction: 'Next action',
  nextFollowUpAt: 'Next follow-up',
  leadSource: 'Lead source',
  employmentType: 'Employment type',
  contractType: 'Contract type',
  workMode: 'Work mode',
  compMin: 'Pay from',
  compMax: 'Pay to',
  compCurrency: 'Currency',
  compUnit: 'Pay unit',
  resumeId: 'Résumé',
  resumeVariantId: 'Résumé version',
  snoozedUntil: 'Snoozed until',
};

function shown(field: ConflictField, value: unknown): string {
  if (value === undefined || value === null || value === '') return 'None';
  if (field === 'status') return statusLabel(value as ApplicationStatus);
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None';
  return String(value);
}

function Version({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <span className="text-[12px] font-semibold uppercase tracking-wide text-ink3">{label}</span>
      {children}
    </div>
  );
}

/** Both versions of every field the two saves disagree on, notes in full. */
export function ApplicationConflictDialog({
  conflict,
  onChoose,
}: {
  conflict: ApplicationConflict;
  onChoose: (choice: ConflictChoice) => void;
}) {
  const { theirs, mine, fields } = conflict;
  return (
    <PipelineDialog
      title="This application changed somewhere else"
      description={`${applicationTitle(theirs)} at ${applicationCompany(theirs)} was saved from another place (the Companion or another tab) while you were editing.`}
      icon={GitMergeIcon}
      hue="amber"
      className="max-w-2xl"
      onClose={() => onChoose('cancel')}
    >
      <div className="jobs-dialog__body grid gap-3">
        {fields.map((field) => {
          const label = FIELD_LABELS[field] ?? field;
          const mineValue = (mine as Record<string, unknown>)[field];
          const theirValue = (theirs as unknown as Record<string, unknown>)[field];
          return (
            <section key={field} aria-label={label} className="grid gap-1.5">
              <h3 className="text-[length:var(--fs-xs)] font-semibold text-ink">{label}</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {field === 'notes' ? (
                  <>
                    <Version label="Yours">
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-edge bg-panel2/40 p-2 font-sans text-[length:var(--fs-xs)] text-ink">
                        {shown(field, mineValue)}
                      </pre>
                    </Version>
                    <Version label="Saved elsewhere">
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-edge bg-panel2/40 p-2 font-sans text-[length:var(--fs-xs)] text-ink">
                        {shown(field, theirValue)}
                      </pre>
                    </Version>
                  </>
                ) : (
                  <>
                    <Version label="Yours">
                      <span className="text-[length:var(--fs-xs)] text-ink">
                        {shown(field, mineValue)}
                      </span>
                    </Version>
                    <Version label="Saved elsewhere">
                      <span className="text-[length:var(--fs-xs)] text-ink">
                        {shown(field, theirValue)}
                      </span>
                    </Version>
                  </>
                )}
              </div>
            </section>
          );
        })}
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Changes to other fields were kept from both sides.
        </p>
      </div>
      <div className="jobs-dialog__foot">
        <Button type="button" variant="quiet" size="sm" onClick={() => onChoose('theirs')}>
          Use theirs
        </Button>
        <Button type="button" variant="primary" size="sm" onClick={() => onChoose('mine')}>
          Keep mine
        </Button>
      </div>
    </PipelineDialog>
  );
}

/**
 * A conflict resolver for the pipeline and the dialog that answers it. Several
 * saves can collide at once (a bulk move); they are asked one at a time.
 */
export function useApplicationConflictPrompt(): { resolve: ConflictResolver; dialog: ReactNode } {
  const queue = useRef<{ conflict: ApplicationConflict; settle: (c: ConflictChoice) => void }[]>(
    [],
  );
  const [current, setCurrent] = useState<ApplicationConflict | null>(null);

  const resolve = useCallback<ConflictResolver>(
    (conflict) =>
      new Promise<ConflictChoice>((settle) => {
        queue.current.push({ conflict, settle });
        if (queue.current.length === 1) setCurrent(conflict);
      }),
    [],
  );

  // Leaving the page saves nothing it was still asking about.
  useEffect(
    () => () => {
      const pending = queue.current.splice(0);
      for (const item of pending) item.settle('cancel');
    },
    [],
  );

  const choose = useCallback((choice: ConflictChoice) => {
    const head = queue.current.shift();
    setCurrent(queue.current[0]?.conflict ?? null);
    head?.settle(choice);
  }, []);

  return {
    resolve,
    dialog: current ? (
      <ApplicationConflictDialog key={current.theirs.id} conflict={current} onChoose={choose} />
    ) : null,
  };
}
