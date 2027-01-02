import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Btn,
  chromeText,
  cn,
  DialogDiscardBar,
  DialogFooter,
  DialogHeader,
  DialogShortcutHint,
  LoadingLine,
  SectionedDialog,
  type DialogSize,
} from '@linearbits/sdk/ui';
import { DialogTemplateToggle } from '@linearbits/design/ui/DialogStudio';
import { PanelContext } from '@jobs/hooks/panelContext';
import { useGuardedClose, type GuardedCloseProps } from '@jobs/hooks/useGuardedClose';
import type { JobsHue } from '@jobs/design/jobsHue';
import { IconChip } from '@jobs/design/components/IconChip';
import { useJobsOverlayTheme } from '@jobs/design/components/JobsOverlayContext';
import '@jobs/design/components/jobsDialogs.css';

export type JobsDialogSize = DialogSize;

/** Cancel button wired to the enclosing `JobsDialog` dirty guard and busy lock. */
export function JobsDialogCancel({
  onLeave,
  children = 'Cancel',
}: {
  readonly onLeave?: (() => void) | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <PanelContext.Consumer>
      {(panel) => (
        <Btn
          variant="quiet"
          size="sm"
          onClick={() => void panel?.close(onLeave)}
          disabled={!panel || panel.busy}
        >
          {children}
        </Btn>
      )}
    </PanelContext.Consumer>
  );
}

/**
 * Centered Linear Jobs dialog mirroring `ErpDialog`: built on `@linearbits/sdk/ui`
 * `SectionedDialog`, with workspace hue & density propagated across the portal,
 * a 2px top accent rule, `LoadingLine`, sticky `DialogStepTabs`, collapsible
 * `DialogTemplateRail`, keyboard submit shortcuts, and guarded close support.
 */
export function JobsDialog({
  open = true,
  onClose,
  title,
  subtitle,
  icon,
  leading,
  headerActions,
  tabs,
  footer,
  shortcutHint,
  size = 'medium',
  role = 'dialog',
  hue: hueOverride,
  scrollResetKey,
  sideRail,
  sideRailOpen: controlledRailOpen,
  defaultSideRailOpen = false,
  onSideRailOpenChange,
  sideRailToggleLabel = 'Templates',
  sideRailCount,
  onSubmitShortcut,
  loading = false,
  dirty = false,
  discardBody,
  discardMode = 'inline',
  busy = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  restoreFocusTo,
  padded = true,
  bodyClassName,
  testId,
  className,
  children,
}: GuardedCloseProps & {
  readonly open?: boolean | undefined;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: ReactNode;
  readonly icon?: LucideIcon | undefined;
  readonly leading?: ReactNode;
  readonly headerActions?: ReactNode;
  readonly tabs?: ReactNode;
  readonly footer?: ReactNode;
  readonly shortcutHint?: ReactNode;
  readonly size?: JobsDialogSize | undefined;
  readonly role?: 'dialog' | 'alertdialog' | undefined;
  readonly hue?: JobsHue | undefined;
  readonly scrollResetKey?: unknown;
  readonly sideRail?: ReactNode;
  readonly sideRailOpen?: boolean | undefined;
  readonly defaultSideRailOpen?: boolean | undefined;
  readonly onSideRailOpenChange?: ((open: boolean) => void) | undefined;
  readonly sideRailToggleLabel?: string | undefined;
  readonly sideRailCount?: number | undefined;
  readonly onSubmitShortcut?: (() => void) | undefined;
  readonly loading?: boolean | undefined;
  /** `inline` shows ERP's flush `DialogDiscardBar`; `confirm` uses `AppConfirmDialogHost`. */
  readonly discardMode?: 'inline' | 'confirm' | undefined;
  readonly closeOnBackdrop?: boolean | undefined;
  readonly closeOnEscape?: boolean | undefined;
  readonly restoreFocusTo?: RefObject<HTMLElement | null> | undefined;
  readonly padded?: boolean | undefined;
  readonly bodyClassName?: string | undefined;
  readonly testId?: string | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const titleId = useId();
  const descId = `${titleId}-desc`;
  const railId = useId();
  const overlayTheme = useJobsOverlayTheme();
  const hue = hueOverride ?? overlayTheme.hue;
  const contentRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [uncontrolledRailOpen, setUncontrolledRailOpen] = useState(defaultSideRailOpen);
  const railOpen = controlledRailOpen ?? uncontrolledRailOpen;
  const showRail = Boolean(sideRail) && railOpen;

  const panel = useGuardedClose(onClose, { dirty, discardBody, busy });

  useEffect(() => {
    if (!open || !dirty) setConfirmingDiscard(false);
  }, [open, dirty]);

  useEffect(() => {
    if (scrollResetKey !== undefined && bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [scrollResetKey]);

  const autoSubmit = useCallback(() => {
    if (onSubmitShortcut) {
      onSubmitShortcut();
      return;
    }
    const forms = contentRef.current?.querySelectorAll<HTMLFormElement>('form');
    if (forms?.length === 1) {
      forms[0]!.requestSubmit();
    }
  }, [onSubmitShortcut]);

  const requestClose = useCallback(() => {
    if (busy) return;
    if (discardMode === 'confirm') {
      void panel.close();
      return;
    }
    if (dirty) {
      setConfirmingDiscard((showing) => !showing);
      return;
    }
    void panel.close();
  }, [busy, dirty, discardMode, panel]);

  // Reflect `busy` as `aria-busy` on the dialog container and keep focus inside
  // when all interactive controls become disabled during a pending action.
  useEffect(() => {
    if (!open) return;
    const dialog = contentRef.current?.closest<HTMLElement>(
      '[role="dialog"], [role="alertdialog"]',
    );
    if (!dialog) return;
    if (busy) {
      dialog.setAttribute('aria-busy', 'true');
      if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        !dialog.contains(active) ||
        (active as HTMLButtonElement).disabled
      ) {
        dialog.focus({ preventScroll: true });
      }
    } else {
      dialog.removeAttribute('aria-busy');
    }
  }, [busy, open]);

  // Support Escape (and busy-state Tab focus lock) events dispatched directly on `window`,
  // honoring the topmost dialog so stacked dialogs behave in LIFO order.
  useEffect(() => {
    if (!open) return undefined;
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const dialog = contentRef.current?.closest<HTMLElement>(
        '[role="dialog"], [role="alertdialog"]',
      );
      if (dialog) {
        const all = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
        if (all[all.length - 1] !== dialog) return;
      }
      if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault();
        requestClose();
      } else if (event.key === 'Tab' && busy && dialog) {
        event.preventDefault();
        if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
        dialog.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [busy, closeOnEscape, open, requestClose]);

  const toggleRail = () => {
    const next = !railOpen;
    if (controlledRailOpen === undefined) setUncontrolledRailOpen(next);
    onSideRailOpenChange?.(next);
  };

  const resolvedLeading = leading ?? (icon ? <IconChip icon={icon} size="sm" /> : undefined);
  const resolvedActions =
    headerActions || sideRail ? (
      <>
        {headerActions}
        {sideRail ? (
          <DialogTemplateToggle
            open={railOpen}
            onToggle={toggleRail}
            label={sideRailToggleLabel}
            controlsId={railId}
            count={sideRailCount}
          />
        ) : null}
      </>
    ) : undefined;

  return (
    <PanelContext.Provider value={panel}>
      <SectionedDialog
        open={open}
        onClose={requestClose}
        size={size}
        role={role}
        labelledBy={titleId}
        describedBy={subtitle ? descId : undefined}
        closeOnBackdrop={closeOnBackdrop}
        closeOnEscape={closeOnEscape}
        restoreFocusTo={restoreFocusTo}
        sideRail={
          sideRail ? (
            <div
              data-hue={hue}
              data-density={overlayTheme.density}
              data-jobs-ui-density={overlayTheme.uiDensity}
              className="jobs-app flex min-h-0 flex-1 flex-col"
            >
              {sideRail}
            </div>
          ) : undefined
        }
        sideRailOpen={showRail}
        dirty={false}
        busy={busy}
        discardMessage={discardBody ?? 'You have unsaved changes. Discard them?'}
        onSubmitShortcut={autoSubmit}
        className={cn('jobs-app jobs-dialog', className)}
      >
        <div
          ref={contentRef}
          data-testid={testId}
          data-hue={hue}
          data-density={overlayTheme.density}
          data-jobs-ui-density={overlayTheme.uiDensity}
          className="jobs-dialog flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <div className="relative shrink-0">
            <DialogHeader
              id={titleId}
              title={title}
              description={subtitle}
              descriptionId={subtitle ? descId : undefined}
              leading={resolvedLeading}
              actions={resolvedActions}
              onClose={requestClose}
              closeLabel="Close"
            />
            <LoadingLine
              loading={loading}
              label="Loading dialog"
              className="absolute inset-x-0 bottom-0 z-20"
            />
          </div>
          {tabs}
          <div
            ref={bodyRef}
            className={cn(
              '@container min-h-0 flex-1 overflow-y-auto overscroll-contain',
              padded ? 'jobs-dialog-body' : 'flex flex-col overflow-hidden p-0',
              bodyClassName,
            )}
          >
            {children}
          </div>
          {confirmingDiscard ? (
            <DialogDiscardBar
              message={discardBody ?? 'You have unsaved changes. Discard them?'}
              onKeepEditing={() => setConfirmingDiscard(false)}
              onDiscard={() => {
                setConfirmingDiscard(false);
                onClose();
              }}
            />
          ) : footer ? (
            <DialogFooter>
              {shortcutHint !== undefined ? (
                shortcutHint ? (
                  <div className={cn(chromeText.xs, 'me-auto flex min-w-0 items-center gap-2')}>
                    {shortcutHint}
                  </div>
                ) : null
              ) : onSubmitShortcut ? (
                <DialogShortcutHint className="me-auto" />
              ) : null}
              {footer}
            </DialogFooter>
          ) : null}
        </div>
      </SectionedDialog>
    </PanelContext.Provider>
  );
}
