import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Maximize2Icon, Minimize2Icon, XIcon, type LucideIcon } from 'lucide-react';
import {
  Btn,
  chromeText,
  cn,
  DialogDiscardBar,
  DialogShortcutHint,
  LoadingLine,
} from '@linearbits/sdk/ui';
import { DialogTemplateToggle, useDialogSubmitShortcut } from '@linearbits/design/ui/DialogStudio';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { PanelContext } from '@jobs/hooks/panelContext';
import { useGuardedClose, type GuardedCloseProps } from '@jobs/hooks/useGuardedClose';
import type { JobsHue } from '@jobs/design/jobsHue';
import { IconChip } from '@jobs/design/components/IconChip';
import { useJobsOverlayTheme } from '@jobs/design/components/JobsOverlayContext';
import '@jobs/design/components/jobsDialogs.css';

const SHEET_WIDE_KEY = 'lb:jobs-sheet-wide';

function readWide(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(SHEET_WIDE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeWide(value: boolean): void {
  try {
    window.localStorage.setItem(SHEET_WIDE_KEY, value ? '1' : '0');
  } catch {
    // Storage unavailable in restricted contexts.
  }
}

export type JobsSheetSize = 'md' | 'lg' | 'xl';

const SHEET_SIZE_WIDTH: Record<
  JobsSheetSize,
  { readonly base: string; readonly wide: string; readonly rail: string }
> = {
  md: {
    base: 'max-w-[min(34rem,100vw)]',
    wide: 'max-w-[min(56rem,100vw)]',
    rail: 'max-w-[min(68rem,100vw)]',
  },
  lg: {
    base: 'max-w-[min(52rem,100vw)]',
    wide: 'max-w-[min(64rem,100vw)]',
    rail: 'max-w-[min(72rem,100vw)]',
  },
  xl: {
    base: 'max-w-[min(62rem,100vw)]',
    wide: 'max-w-[min(72rem,100vw)]',
    rail: 'max-w-[min(78rem,100vw)]',
  },
};

/** Cancel button wired to the enclosing `JobsSheet` dirty guard and busy lock. */
export function JobsSheetCancel({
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
 * Right-hand Linear Jobs side sheet mirroring `linear-erp`'s `Sheet`:
 * portalled with workspace hue & density tokens, 2px top accent rule,
 * `LoadingLine`, sticky `DialogStepTabs`, collapsible `DialogTemplateRail`,
 * expandable width (`lb:jobs-sheet-wide`), inline `DialogDiscardBar` or
 * confirm-host dirty guard, focus trap, scroll lock, and safe-area footer.
 */
export function JobsSheet({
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
  size = 'md',
  hue: hueOverride,
  expandable = true,
  defaultExpanded = false,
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
  restoreFocusTo,
  closeLabel = 'Close',
  padded = true,
  bodyClassName,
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
  readonly size?: JobsSheetSize | undefined;
  readonly hue?: JobsHue | undefined;
  readonly expandable?: boolean | undefined;
  readonly defaultExpanded?: boolean | undefined;
  readonly scrollResetKey?: unknown;
  readonly sideRail?: ReactNode;
  readonly sideRailOpen?: boolean | undefined;
  readonly defaultSideRailOpen?: boolean | undefined;
  readonly onSideRailOpenChange?: ((open: boolean) => void) | undefined;
  readonly sideRailToggleLabel?: string | undefined;
  readonly sideRailCount?: number | undefined;
  readonly onSubmitShortcut?: (() => void) | undefined;
  readonly loading?: boolean | undefined;
  readonly discardMode?: 'inline' | 'confirm' | undefined;
  readonly restoreFocusTo?: RefObject<HTMLElement | null> | undefined;
  readonly closeLabel?: string | undefined;
  readonly padded?: boolean | undefined;
  readonly bodyClassName?: string | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const titleId = useId();
  const subtitleId = `${titleId}-subtitle`;
  const railId = useId();
  const overlayTheme = useJobsOverlayTheme();
  const hue = hueOverride ?? overlayTheme.hue;
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [storedWide, setStoredWide] = useState<boolean>(readWide);
  const [sizedWide, setSizedWide] = useState<boolean>(defaultExpanded);
  const wide = size === 'md' ? (defaultExpanded ? sizedWide : storedWide) : sizedWide;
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

  const autoSubmit = useCallback(() => {
    if (onSubmitShortcut) {
      onSubmitShortcut();
      return;
    }
    const forms = panelRef.current?.querySelectorAll<HTMLFormElement>('form');
    if (forms?.length === 1) {
      forms[0]!.requestSubmit();
    }
  }, [onSubmitShortcut]);

  const handleSubmitKey = useDialogSubmitShortcut(autoSubmit, {
    allowSaveChord: Boolean(onSubmitShortcut),
    disabled: busy,
  });

  useFocusTrap(open, panelRef, {
    onEscape: requestClose,
    ...(restoreFocusTo ? { fallbackFocusRef: restoreFocusTo } : {}),
  });
  useBodyScrollLock(open);

  if (!open || typeof document === 'undefined') return null;

  const toggleWide = () => {
    if (size === 'md' && !defaultExpanded) {
      const next = !storedWide;
      setStoredWide(next);
      writeWide(next);
    } else {
      setSizedWide((prev) => !prev);
    }
  };

  const toggleRail = () => {
    const next = !railOpen;
    if (controlledRailOpen === undefined) setUncontrolledRailOpen(next);
    onSideRailOpenChange?.(next);
  };

  const sizeWidths = SHEET_SIZE_WIDTH[size];
  const resolvedLeading = leading ?? (icon ? <IconChip icon={icon} size="sm" /> : null);

  return createPortal(
    <PanelContext.Provider value={panel}>
      <div
        data-hue={hue}
        data-density={overlayTheme.density}
        data-jobs-ui-density={overlayTheme.uiDensity}
        className="jobs-overlay jobs-app fixed inset-0 z-[70] flex items-end justify-end sm:items-stretch sm:p-2"
      >
        <button
          type="button"
          aria-label="Close"
          tabIndex={-1}
          onClick={requestClose}
          className="jobs-dialog-backdrop absolute inset-0 cursor-default motion-safe:animate-fade-in"
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={subtitle ? subtitleId : undefined}
          data-hue={hue}
          data-density={overlayTheme.density}
          data-jobs-ui-density={overlayTheme.uiDensity}
          onKeyDown={handleSubmitKey}
          className={cn(
            'jobs-sheet relative flex w-full flex-col overflow-hidden rounded-[calc(var(--radius)+0.375rem)] overscroll-contain transition-[max-width] duration-200 ease-[var(--jobs-ease-drawer,cubic-bezier(0.32,0.72,0,1))] motion-reduce:transition-none max-sm:mt-auto max-sm:h-auto max-sm:max-h-[92dvh] max-sm:rounded-t-2xl max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 sm:h-full md:flex-row',
            showRail ? sizeWidths.rail : wide ? sizeWidths.wide : sizeWidths.base,
            className,
          )}
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <div className="relative shrink-0">
              <header
                data-slot="dialog-header"
                className="flex flex-wrap items-center gap-2 sm:flex-nowrap"
              >
                {resolvedLeading ? (
                  <div className="shrink-0 self-center">{resolvedLeading}</div>
                ) : null}
                <div className="min-w-0 flex-1 self-center">
                  <h2 id={titleId} title={title} className="truncate">
                    {title}
                  </h2>
                  {subtitle ? (
                    <div
                      id={subtitleId}
                      className="text-[length:var(--fs-xs)] leading-4 text-ink3 [overflow-wrap:anywhere]"
                    >
                      {subtitle}
                    </div>
                  ) : null}
                </div>
                <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1 self-center max-sm:order-last max-sm:basis-full max-sm:justify-end sm:gap-1.5">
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
                  {expandable ? (
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={toggleWide}
                      aria-pressed={wide}
                      aria-label={wide ? 'Compact panel width' : 'Expand panel width'}
                      title={wide ? 'Compact panel width' : 'Expand panel width'}
                      className="hidden size-8 shrink-0 place-items-center rounded-md text-foreground-lighter transition hover:bg-surface-75 hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 sm:grid"
                    >
                      {wide ? (
                        <Minimize2Icon className="size-4" aria-hidden />
                      ) : (
                        <Maximize2Icon className="size-4" aria-hidden />
                      )}
                    </button>
                  ) : null}
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={requestClose}
                    aria-label={closeLabel}
                    className="grid size-8 shrink-0 place-items-center rounded-md text-foreground-lighter transition hover:bg-surface-75 hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 pointer-coarse:size-11"
                  >
                    <XIcon className="size-4" aria-hidden />
                  </button>
                </div>
              </header>
              <LoadingLine
                loading={loading}
                label="Loading panel"
                className="absolute inset-x-0 bottom-0 z-20"
              />
            </div>
            {tabs}
            <div
              ref={bodyRef}
              className={cn(
                '@container min-h-0 flex-1 overflow-y-auto overscroll-contain bg-studio',
                padded ? 'jobs-sheet__body' : 'flex flex-col overflow-hidden p-0',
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
              <footer
                data-slot="dialog-footer"
                className="flex shrink-0 flex-wrap items-center justify-end gap-2"
              >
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
              </footer>
            ) : null}
          </div>
          {showRail ? (
            <div
              id={railId}
              data-slot="jobs-sheet-rail"
              className="flex min-h-0 max-h-[38dvh] w-full shrink-0 flex-col border-t border-[var(--jh-line)] md:max-h-none md:w-[20rem] md:border-s md:border-t-0"
            >
              {sideRail}
            </div>
          ) : null}
        </div>
      </div>
    </PanelContext.Provider>,
    document.body,
  );
}
