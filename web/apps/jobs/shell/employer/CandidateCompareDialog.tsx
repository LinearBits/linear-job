import { useRef } from 'react';
import {
  ArrowUpRightIcon,
  CalendarDaysIcon,
  GitCompareArrowsIcon,
  UserRoundIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import type { ApplicantSummary } from '@jobs/platform/api/employerApi';
import { applicantId } from './employerCandidatesHelpers';
import { Monogram, StatusPill, formatEmployerDate } from './employerUi';

/** The dialog narrows to the number of candidates, so two never sit beside empty columns. */
const WIDTH: Partial<Record<number, string>> = { 2: 'max-w-3xl', 3: 'max-w-4xl' };
const COLUMNS: Partial<Record<number, string>> = { 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3' };

/** Side by side: role, stage, owner and date for two to four selected candidates. */
export function CandidateCompareDialog({
  applicants,
  onClose,
  onOpen,
}: {
  applicants: ApplicantSummary[];
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useFocusTrap(true, panelRef, {
    onEscape: onClose,
    initialFocusSelector: 'button[aria-label="Close comparison"]',
  });
  useBodyScrollLock(true);

  return (
    <div
      className="jobs-dialog-backdrop fixed inset-0 z-[var(--z-modal,100)] grid items-end sm:items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="candidate-compare-title"
        className={cn(
          'jobs-dialog mx-auto flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-b-none sm:rounded-b-[calc(var(--radius)+0.5rem)]',
          WIDTH[applicants.length] ?? 'max-w-5xl',
        )}
      >
        <JobsDialogHeader
          titleId="candidate-compare-title"
          title={`Compare ${applicants.length} candidates`}
          icon={GitCompareArrowsIcon}
          onClose={onClose}
          closeLabel="Close comparison"
        />
        <div
          className={cn(
            'jobs-dialog__body grid gap-3 overflow-auto sm:grid-cols-2',
            COLUMNS[applicants.length] ?? 'lg:grid-cols-4',
          )}
        >
          {applicants.map((applicant) => (
            <article key={applicantId(applicant)} className="jobs-card flex min-w-0 flex-col p-3">
              <div className="flex items-center gap-2.5">
                <Monogram name={applicant.candidateName} size="md" />
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-ink">
                    {applicant.candidateName}
                  </h3>
                  <p className="truncate text-xs text-ink3">{applicant.jobTitle}</p>
                </div>
              </div>
              <dl className="mt-3 grid gap-2 border-t border-edge pt-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink3">Stage</dt>
                  <dd>
                    <StatusPill status={applicant.stage} />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-1.5 text-ink3">
                    <UserRoundIcon className="size-3.5" aria-hidden />
                    Owner
                  </dt>
                  <dd className="truncate font-medium text-ink2">
                    {applicant.assigneeName || 'Unassigned'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-1.5 text-ink3">
                    <CalendarDaysIcon className="size-3.5" aria-hidden />
                    Applied
                  </dt>
                  <dd className="font-medium tabular-nums text-ink2">
                    {formatEmployerDate(applicant.submittedAt)}
                  </dd>
                </div>
              </dl>
              <Button
                className="mt-3 w-full"
                size="xs"
                onClick={() => onOpen(applicantId(applicant))}
              >
                Open application
                <ArrowUpRightIcon className="size-3.5" aria-hidden />
              </Button>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
