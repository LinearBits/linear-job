import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Maximize2Icon, Minimize2Icon, XIcon, type LucideIcon } from 'lucide-react';
import {
  DialogShortcutHint,
  DialogTemplateToggle,
  useDialogSubmitShortcut,
} from '@linearbits/design/ui/DialogStudio';
import { cn } from '@/lib/utils/cn';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import type { JobsHue } from '@jobs/design/jobsHue';
import { PanelContext } from '@jobs/hooks/panelContext';
import { useGuardedClose, type GuardedCloseProps } from '@jobs/hooks/useGuardedClose';

export { PanelCancel as SideSheetCancel } from './PanelCancel';

const SHEET_WIDTH = {
  md: 'max-w-xl',
  // Records with many sections (an application) use the extra width on desktops.
  lg: 'max-w-xl lg:max-w-2xl xl:max-w-3xl',
} as const;

/**
 * Right-hand sheet (full screen on phones) with a focus trap and scroll lock.
 * The head takes an icon chip, or a `leading` node such as a company logo.
 * Give it `dirty` when it holds a form, or call `useUnsavedGuard` in the form:
 * Escape, the backdrop, the close icon and `SideSheetCancel` then ask before the
 * edits are dropped, as do links, Back and a reload. `busy` keeps it open while a
 * save runs.
 */
export function SideSheet({
  title,
  subtitle,
  icon,
  hue,
  leading,
  actions,
  tabs,
  scrollResetKey,
  onClose,
  children,
  footer,
  shortcutHint,
  size = 'md',
  expandable = true,
  defaultExpanded = false,
  sideRail,
  sideRailOpen: controlledRailOpen,
  defaultSideRailOpen = false,
  onSideRailOpenChange,
  sideRailToggleLabel = 'Templates',
  sideRailCount,
  onSubmitShortcut,
  dirty,
  discardBody,
  busy = false,
}: GuardedCloseProps & {
  title: string;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  hue?: JobsHue;
  leading?: ReactNode;
  actions?: ReactNode;
  /** Optional flush tab bar rendered sticky directly below the header (e.g. `DialogStepTabs`). */
  tabs?: ReactNode;
  /** Changing this value scrolls the sheet body back to the top (e.g. active tab id). */
  scrollResetKey?: unknown;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  shortcutHint?: ReactNode;
  size?: keyof typeof SHEET_WIDTH;
  expandable?: boolean;
  defaultExpanded?: boolean;
  /** Optional collapsible side-by-side rail (e.g. searchable `DialogTemplateRail`). */
  sideRail?: ReactNode;
  sideRailOpen?: boolean;
  defaultSideRailOpen?: boolean;
  onSideRailOpenChange?: (open: boolean) => void;
  sideRailToggleLabel?: string;
  sideRailCount?: number;
  /** Triggered by `⌘/Ctrl+Enter` or `⌘/Ctrl+S` (IME-safe). */
  onSubmitShortcut?: (() => void) | undefined;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (scrollResetKey !== undefined && bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [scrollResetKey]);
  const subtitleId = useId();
  const railId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [uncontrolledRailOpen, setUncontrolledRailOpen] = useState(defaultSideRailOpen);
  const railOpen = controlledRailOpen ?? uncontrolledRailOpen;
  const showRail = Boolean(sideRail) && railOpen;
  const panel = useGuardedClose(onClose, { dirty, discardBody, busy });
  const close = () => void panel.close();
  const autoSubmit = useCallback(() => {
    if (onSubmitShortcut) {
      onSubmitShortcut();
      return;
    }
    const forms = panelRef.current?.querySelectorAll<HTMLFormElement>('form');
    if (forms?.length === 1) forms[0]!.requestSubmit();
  }, [onSubmitShortcut]);
  const handleSubmitKey = useDialogSubmitShortcut(autoSubmit, {
    allowSaveChord: Boolean(onSubmitShortcut),
    disabled: busy,
  });
  const toggleRail = () => {
    const next = !railOpen;
    if (controlledRailOpen === undefined) setUncontrolledRailOpen(next);
    onSideRailOpenChange?.(next);
  };
  useFocusTrap(true, panelRef, { onEscape: close });
  useBodyScrollLock(true);

  const headerControls = (
    <>
      {actions}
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
          onClick={() => setExpanded((v) => !v)}
          aria-pressed={expanded}
          aria-label={expanded ? 'Compact panel width' : 'Expand panel width'}
          title={expanded ? 'Compact panel width' : 'Expand panel width'}
          className="hidden size-8 shrink-0 place-items-center rounded-md text-foreground-lighter transition hover:bg-surface-75 hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 sm:grid"
        >
          {expanded ? (
            <Minimize2Icon className="h-4 w-4" aria-hidden />
          ) : (
            <Maximize2Icon className="h-4 w-4" aria-hidden />
          )}
        </button>
      ) : null}
    </>
  );

  return (
    <PanelContext.Provider value={panel}>
      <div className="fixed inset-0 z-[70] flex justify-end sm:p-2">
        <button
          type="button"
          aria-label="Close"
          tabIndex={-1}
          onClick={close}
          className="jobs-dialog-backdrop absolute inset-0 cursor-default motion-safe:animate-fade-in"
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={subtitle ? subtitleId : undefined}
          data-hue={hue}
          onKeyDown={handleSubmitKey}
          className={cn(
            'jobs-dialog relative flex h-full w-full flex-col overflow-hidden border-s border-border-default bg-surface-100 transition-[max-width] duration-200 motion-safe:animate-sheet-in-right motion-reduce:transition-none max-sm:rounded-none max-sm:border-0 md:flex-row',
            showRail
              ? 'max-w-[min(68rem,100vw)]'
              : expanded
                ? 'max-w-[min(60rem,100vw)]'
                : SHEET_WIDTH[size],
          )}
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {leading ? (
              <div className="jobs-dialog__head max-h-[40dvh] shrink-0 overflow-y-auto overscroll-contain max-sm:flex-wrap">
                {leading}
                <div className="min-w-0 flex-1 self-center">
                  <h2
                    id={titleId}
                    title={title}
                    className="text-sm font-semibold leading-5 text-ink [overflow-wrap:anywhere]"
                  >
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
                  {headerControls}
                </div>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={close}
                  aria-label="Close"
                  className="sticky top-0 grid size-8 shrink-0 place-items-center self-start rounded-lg bg-surface-100 text-foreground-lighter transition hover:bg-surface-75 hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 pointer-coarse:size-11"
                >
                  <XIcon className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ) : (
              <JobsDialogHeader
                titleId={titleId}
                title={title}
                description={subtitle}
                descriptionId={subtitleId}
                {...(icon ? { icon } : {})}
                actions={headerControls}
                onClose={close}
              />
            )}
            {tabs}
            <div
              ref={bodyRef}
              className="jobs-dialog__body min-h-0 flex-1 overflow-y-auto overscroll-contain bg-studio"
            >
              {children}
            </div>
            {footer ? (
              <footer className="jobs-dialog__foot max-h-[30dvh] shrink-0 overflow-y-auto overscroll-contain border-t border-border-default bg-surface-75 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
                {shortcutHint !== undefined ? (
                  shortcutHint ? (
                    <div className="me-auto flex min-w-0 items-center gap-2">{shortcutHint}</div>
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
              className="flex min-h-0 max-h-[38dvh] w-full shrink-0 flex-col border-t border-border-default md:max-h-none md:w-[20rem] md:border-s md:border-t-0"
            >
              {sideRail}
            </div>
          ) : null}
        </div>
      </div>
    </PanelContext.Provider>
  );
}
