import { lazy, Suspense, type ReactNode } from 'react';
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { PinButton } from '@jobs/shell/studio/PinButton';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { AcceptOfferDialog } from './AcceptOfferDialog';

/** Where the open card sits in the list on screen, and how to step to its neighbours. */
export interface ApplicationDetailNav {
  index: number;
  total: number;
  onStep: (direction: -1 | 1) => void;
}

const NAV_BUTTON =
  'grid size-8 shrink-0 place-items-center rounded-lg text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:pointer-events-none disabled:opacity-40';

const TemplateComposerDialog = lazy(() =>
  import('@jobs/shell/apply/templates/TemplateComposerDialog').then((m) => ({
    default: m.TemplateComposerDialog,
  })),
);

const ScheduleInterviewDrawer = lazy(() =>
  import('../interviews/ScheduleInterviewDrawer').then((m) => ({
    default: m.ScheduleInterviewDrawer,
  })),
);

export function ApplicationDetailHeaderActions({
  app,
  title,
  company,
  nav,
  busy,
  onStep,
}: {
  app: Application;
  title: string;
  company: string;
  nav?: ApplicationDetailNav | undefined;
  busy: boolean;
  onStep: (direction: -1 | 1) => void;
}) {
  return (
    <>
      <PinButton
        item={{
          id: `application:${app.id}`,
          kind: 'application',
          label: title,
          subtitle: company,
          to: `${JOBS_PATHS.pipeline}?app=${encodeURIComponent(app.id)}`,
          badge: statusLabel(app.status),
        }}
      />
      {nav ? (
        <>
          <span className="text-[12px] tabular-nums text-ink3 max-sm:sr-only">
            {nav.index + 1} of {nav.total}
          </span>
          <button
            tabIndex={0}
            type="button"
            onClick={() => onStep(-1)}
            disabled={busy || nav.index === 0}
            aria-label="Previous application"
            aria-keyshortcuts="k"
            title="Previous application (k)"
            className={NAV_BUTTON}
          >
            <ChevronUpIcon className="h-4 w-4" aria-hidden />
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={() => onStep(1)}
            disabled={busy || nav.index >= nav.total - 1}
            aria-label="Next application"
            aria-keyshortcuts="j"
            title="Next application (j)"
            className={NAV_BUTTON}
          >
            <ChevronDownIcon className="h-4 w-4" aria-hidden />
          </button>
        </>
      ) : null}
    </>
  );
}

export function ApplicationDetailRemoveFooter({
  removing,
  onCancel,
  onRemove,
}: {
  removing: boolean;
  onCancel: () => void;
  onRemove: () => void;
}) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-end gap-2">
      <span className="me-auto text-[length:var(--fs-xs)] text-ink2">
        Remove this application permanently? This can’t be undone.
      </span>
      <Button variant="quiet" size="xs" onClick={onCancel}>
        Keep
      </Button>
      <Button variant="danger" size="xs" loading={removing} onClick={onRemove}>
        Remove
      </Button>
    </div>
  );
}

export function ApplicationDetailDialogs({
  app,
  title,
  company,
  otherOpenCount,
  withdrawalDialog,
  composing,
  scheduling,
  acceptingOffer,
  onCloseComposer,
  onCloseScheduler,
  onCloseAcceptOffer,
  onOfferAccepted,
  onReviewed,
}: {
  app: Application;
  title: string;
  company: string;
  otherOpenCount: number;
  withdrawalDialog: ReactNode;
  composing: boolean;
  scheduling: boolean;
  acceptingOffer: boolean;
  onCloseComposer: () => void;
  onCloseScheduler: () => void;
  onCloseAcceptOffer: () => void;
  onOfferAccepted?: (() => void) | undefined;
  onReviewed?: (() => void) | undefined;
}) {
  const { push } = useToast();
  return (
    <>
      {withdrawalDialog}
      {composing ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading composer…
            </div>
          }
        >
          <TemplateComposerDialog
            status={app.status}
            context={{ role: title, company }}
            onClose={onCloseComposer}
          />
        </Suspense>
      ) : null}

      {scheduling && app.job ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading scheduler…
            </div>
          }
        >
          <ScheduleInterviewDrawer job={app.job} application={app} onClose={onCloseScheduler} />
        </Suspense>
      ) : null}
      {acceptingOffer ? (
        <AcceptOfferDialog
          app={app}
          otherOpenCount={otherOpenCount}
          onClose={onCloseAcceptOffer}
          onAccepted={(res) => {
            onCloseAcceptOffer();
            const parts = ['Offer accepted — congratulations!'];
            if (res.aiApplyPaused) parts.push('AI Apply paused.');
            if (res.withdrawnCount > 0) {
              parts.push(
                `Withdrew ${res.withdrawnCount} other open role${res.withdrawnCount === 1 ? '' : 's'}.`,
              );
            }
            push(parts.join(' '), 'good');
            onOfferAccepted?.();
            onReviewed?.();
          }}
        />
      ) : null}
    </>
  );
}
