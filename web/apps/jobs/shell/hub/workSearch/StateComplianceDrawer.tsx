import { useRef } from 'react';
import {
  CheckIcon,
  ClockIcon,
  ExternalLinkIcon,
  FileCheck2Icon,
  FileDownIcon,
  FileTextIcon,
  MapPinIcon,
  ShieldCheckIcon,
  XIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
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
  const drawerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, drawerRef, {
    onEscape: onClose,
    initialFocusSelector: 'button[aria-label="Close drawer"]',
  });
  useBodyScrollLock(true);

  const spec = stateSpec(stateCode);
  const research = getStateResearch(stateCode);
  const hasOfficial = spec.officialForm !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="state-drawer-title"
      className="fixed inset-0 z-[var(--z-modal,100)] flex justify-end bg-black/40 backdrop-blur-sm transition-opacity motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={drawerRef}
        className="relative flex h-full w-full max-w-lg flex-col border-s border-edge bg-surface shadow-2xl transition-transform motion-safe:animate-in motion-safe:slide-in-from-right motion-safe:duration-200"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-edge px-5 py-4">
          <div className="min-w-0 pe-2">
            <div className="flex items-center gap-2">
              <span className="grid size-7 place-items-center rounded-md bg-panel2 font-bold tabular-nums text-ink text-sm">
                {spec.code}
              </span>
              <h2 id="state-drawer-title" className="text-lg font-bold tracking-tight text-ink">
                {spec.name}
              </h2>
              {isHomeState ? (
                <span className="jobs-tag">
                  <span aria-hidden className="jobs-dot jobs-dot--good" />
                  Your state
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-ink3 truncate">{research.agencyName}</p>
          </div>
          <button
            tabIndex={0}
            type="button"
            aria-label="Close drawer"
            onClick={onClose}
            className="grid size-8 place-items-center rounded-lg text-ink3 transition-[color,background-color,transform] hover:bg-panel2 hover:text-ink active:scale-[0.95] pointer-coarse:size-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <XIcon className="size-4" aria-hidden />
          </button>
        </div>

        {/* Action bar */}
        <div className="flex items-center gap-2 border-b border-edge bg-panel px-5 py-3">
          {!isHomeState ? (
            <Button
              size="sm"
              variant="quiet"
              className="flex-1 text-xs"
              onClick={() => onSelectHomeState(spec.code)}
            >
              <MapPinIcon className="size-3.5 text-ink3" aria-hidden />
              Set as my state
            </Button>
          ) : (
            <div className="flex flex-1 items-center gap-1.5 px-2 text-xs font-medium text-ink2">
              <CheckIcon className="size-3.5 text-good" aria-hidden />
              Your weeks are counted by these rules
            </div>
          )}
          <Button
            size="sm"
            variant="primary"
            className="flex-1 text-xs"
            onClick={() => onOpenExport(spec.code)}
          >
            <FileDownIcon className="size-3.5" aria-hidden />
            Export {spec.name} record
          </Button>
        </div>

        {/* Content body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-sm">
          {/* Key requirements card */}
          <section className="rounded-xl border border-edge bg-panel p-4 space-y-3">
            <h3 className="text-xs font-semibold text-ink2">Each week</h3>
            <div className="flex items-start gap-3">
              <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--jobs-muted-fill)] text-ink2">
                <ClockIcon className="size-4" aria-hidden />
              </div>
              <div>
                <p className="font-semibold text-ink">{weeklyTarget(spec)}</p>
                <p className="text-xs text-ink3 mt-0.5">
                  Benefit weeks end on{' '}
                  <span className="font-medium text-ink2">
                    {spec.weekEndingDay === 0 ? 'Sunday' : 'Saturday'}
                  </span>
                  ; an activity counts in the week it happened.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 pt-2 border-t border-edge">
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
                <p className="text-xs text-ink3 mt-0.5">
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

          {/* Acceptable activities */}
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

          {/* Agency & Portal */}
          <section className="rounded-xl border border-edge bg-panel p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-ink2">Agency</h3>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-ink">{research.agencyName}</p>
                <p className="text-xs text-ink3 mt-0.5">
                  You certify each week and send any proof through the state’s site.
                </p>
              </div>
              <a
                href={research.portalUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:border-edge2 transition-colors"
              >
                State site
                <ExternalLinkIcon className="size-3 text-ink3" aria-hidden />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </div>
          </section>

          {/* Audit & Recordkeeping */}
          <section className="rounded-xl border border-edge bg-panel2/60 p-4 space-y-2">
            <div className="flex items-center gap-2 text-ink font-semibold text-xs">
              <ShieldCheckIcon className="size-4 text-good" aria-hidden />
              Keep your records for {research.auditRetention}
            </div>
            <p className="text-xs text-ink3 leading-relaxed">
              States audit weekly claims at random. Keep your exported PDFs and confirmation emails
              for {research.auditRetention} from the date you claimed. We never fill in your SSN or
              claimant ID; write them in by hand before you submit.
            </p>
          </section>

          {/* Research notes if available */}
          {research.notes ? (
            <section className="space-y-1.5 text-xs text-ink3 pt-1 border-t border-edge">
              <h3 className="font-medium text-ink2">Notes from our research</h3>
              <p className="leading-relaxed text-[12px] line-clamp-6">{research.notes}</p>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
