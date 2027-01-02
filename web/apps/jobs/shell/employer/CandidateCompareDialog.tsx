import {
  ArrowUpRightIcon,
  CalendarDaysIcon,
  GitCompareArrowsIcon,
  UserRoundIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { JobsDialog, JobsDialogCancel } from '@jobs/shell/components/JobsDialog';
import type { ApplicantSummary } from '@jobs/platform/api/employerApi';
import { applicantId } from './employerCandidatesHelpers';
import { Monogram, StatusPill, formatEmployerDate } from './employerUi';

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
  return (
    <JobsDialog
      open
      size="xlarge"
      hue="orange"
      icon={GitCompareArrowsIcon}
      title={`Compare ${applicants.length} candidates`}
      subtitle="Role, stage, owner, and submission date side by side"
      onClose={onClose}
      className={WIDTH[applicants.length] ?? 'max-w-5xl'}
      footer={<JobsDialogCancel>Close comparison</JobsDialogCancel>}
    >
      <div
        className={cn(
          'grid gap-3 @sm:grid-cols-2',
          COLUMNS[applicants.length] ?? 'lg:grid-cols-4',
        )}
      >
        {applicants.map((applicant) => (
          <article key={applicantId(applicant)} className="jobs-card flex min-w-0 flex-col p-3.5">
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
    </JobsDialog>
  );
}
