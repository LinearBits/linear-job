import {
  CheckIcon,
  ClockIcon,
  ExternalLinkIcon,
  FileCheck2Icon,
  FileDownIcon,
  FileTextIcon,
  MapPinIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { JobsSheet, JobsSheetCancel } from '@jobs/shell/components/JobsSheet';
import { stateSpec, type StateCode } from './stateRegistry';
import { getStateResearch } from './stateResearchData';
import { weeklyTarget } from './StateSummaryCard';

interface StateComplianceDrawerProps {
  stateCode: StateCode;
  isHomeState: boolean;
  onSelectHomeState: (code: StateCode) => void;
  onOpenExport: (code: StateCode) => void;
  onClose: () => void;
}

export function StateComplianceDrawer({
  stateCode,
  isHomeState,
  onSelectHomeState,
  onOpenExport,
  onClose,
}: StateComplianceDrawerProps) {
  const spec = stateSpec(stateCode);
  const research = getStateResearch(stateCode);
  const hasOfficial = spec.officialForm !== null;

  return (
    <JobsSheet
      open
      size="md"
      title={spec.name}
      subtitle={research.agencyName}
      leading={
        <span className="grid size-8 place-items-center rounded-md border border-[var(--jh-line)] bg-[var(--jh-soft)] text-sm font-bold tabular-nums text-[var(--jh-ink)]">
          {spec.code}
        </span>
      }
      headerActions={
        isHomeState ? (
          <span className="jobs-tag">
            <span aria-hidden className="jobs-dot jobs-dot--good" />
            Your state
          </span>
        ) : undefined
      }
      closeLabel="Close drawer"
      onClose={onClose}
      footer={
        <>
          {!isHomeState ? (
            <Button
              size="sm"
              variant="quiet"
              className="me-auto text-xs"
              onClick={() => onSelectHomeState(spec.code)}
            >
              <MapPinIcon className="size-3.5 text-ink3" aria-hidden />
              Set as my state
            </Button>
          ) : (
            <span className="me-auto inline-flex items-center gap-1.5 text-xs font-medium text-ink2">
              <CheckIcon className="size-3.5 text-good" aria-hidden />
              Active state rules
            </span>
          )}
          <JobsSheetCancel>Close</JobsSheetCancel>
          <Button
            size="sm"
            variant="primary"
            className="text-xs"
            onClick={() => onOpenExport(spec.code)}
          >
            <FileDownIcon className="size-3.5" aria-hidden />
            Export {spec.name} record
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <section className="space-y-3 rounded-xl border border-edge bg-panel p-4">
          <h3 className="text-xs font-semibold text-ink2">Each week</h3>
          <div className="flex items-start gap-3">
            <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--jobs-muted-fill)] text-ink2">
              <ClockIcon className="size-4" aria-hidden />
            </div>
            <div>
              <p className="font-semibold text-ink">{weeklyTarget(spec)}</p>
              <p className="mt-0.5 text-xs text-ink3">
                Benefit weeks end on{' '}
                <span className="font-medium text-ink2">
                  {spec.weekEndingDay === 0 ? 'Sunday' : 'Saturday'}
                </span>
                ; an activity counts in the week it happened.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 border-t border-edge pt-2.5">
            <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--jobs-muted-fill)] text-ink2">
              {hasOfficial ? (
                <FileCheck2Icon className="size-4" aria-hidden />
              ) : (
                <FileTextIcon className="size-4" aria-hidden />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">
                {hasOfficial ? 'We fill in the state’s form' : 'Your own log is accepted'}
              </p>
              <p className="mt-0.5 text-xs text-ink3">
                {hasOfficial
                  ? `LinearBits fills ${spec.name}’s own ${spec.officialFormName ?? 'form'} with your tracked dates and details.`
                  : `${spec.name} accepts a self-kept log containing contact dates, employers, positions, and results.`}
              </p>
              {spec.officialFormUrl ? (
                <a
                  href={spec.officialFormUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-ink2 hover:text-ink hover:underline"
                >
                  The state’s own form
                  <ExternalLinkIcon className="size-3" aria-hidden />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : null}
            </div>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-ink2">What counts as an activity</h3>
          <ul className="grid gap-2 text-xs text-ink2">
            {research.acceptableActivities.map((act, index) => (
              <li key={index} className="flex items-start gap-2">
                <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-good" aria-hidden />
                <span>{act}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-2.5 rounded-xl border border-edge bg-panel p-4">
          <h3 className="text-xs font-semibold text-ink2">Agency</h3>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-ink">{research.agencyName}</p>
              <p className="mt-0.5 text-xs text-ink3">
                You certify each week and send any proof through the state’s site.
              </p>
            </div>
            <a
              href={research.portalUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-edge2"
            >
              State site
              <ExternalLinkIcon className="size-3 text-ink3" aria-hidden />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
        </section>

        <section className="space-y-2 rounded-xl border border-edge bg-panel2/60 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink">
            <ShieldCheckIcon className="size-4 text-good" aria-hidden />
            Keep your records for {research.auditRetention}
          </div>
          <p className="text-xs leading-relaxed text-ink3">
            States audit weekly claims at random. Keep your exported PDFs and confirmation emails
            for {research.auditRetention} from the date you claimed. We never fill in your SSN or
            claimant ID; write them in by hand before you submit.
          </p>
        </section>

        {research.notes ? (
          <section className="space-y-1.5 border-t border-edge pt-2 text-xs text-ink3">
            <h3 className="font-medium text-ink2">Notes from our research</h3>
            <p className="line-clamp-6 text-[12px] leading-relaxed">{research.notes}</p>
          </section>
        ) : null}
      </div>
    </JobsSheet>
  );
}
