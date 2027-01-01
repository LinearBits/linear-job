import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { DialogTemplateToggle, useDialogSubmitShortcut } from '@linearbits/design/ui/DialogStudio';
import { cn } from '@/lib/utils/cn';
import { useBodyScrollLock } from '@/lib/utils/useBodyScrollLock';
import { useFocusTrap } from '@/lib/utils/useFocusTrap';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { PanelContext } from '@jobs/hooks/panelContext';
import { useGuardedClose, type GuardedCloseProps } from '@jobs/hooks/useGuardedClose';

export { PanelCancel as PipelineDialogCancel } from './PanelCancel';

/**
 * A centred Jobs dialog: hued head, then the caller's body and footer. `dirty`,
 * `discardBody` and `busy` guard its closing the way they do on `SideSheet`.
 */
export function PipelineDialog({
  title,
  description,
  icon,
  headerActions,
  tabs,
  scrollResetKey,
  onClose,
  className,
  children,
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
  description?: ReactNode;
  icon?: LucideIcon;
  headerActions?: ReactNode;
  /** Optional flush tab bar rendered sticky directly below the header (e.g. `DialogStepTabs`). */
  tabs?: ReactNode;
  /** Changing this value scrolls the dialog content back to the top (e.g. active tab id). */
  scrollResetKey?: unknown;
  onClose: () => void;
  className?: string;
  children: ReactNode;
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
  const contentRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (scrollResetKey !== undefined && contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  }, [scrollResetKey]);
  const descriptionId = useId();
  const railId = useId();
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

  return (
    <PanelContext.Provider value={panel}>
      <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto p-3 sm:p-6">
        <button
          type="button"
          aria-label="Close"
          tabIndex={-1}
          onClick={close}
          className="jobs-dialog-backdrop fixed inset-0 cursor-default motion-safe:animate-fade-in"
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          onKeyDown={handleSubmitKey}
          className={cn(
            'jobs-dialog relative flex max-h-[calc(100dvh-1.5rem)] w-full flex-col overflow-hidden overscroll-contain motion-safe:animate-dialog-in md:flex-row',
            showRail ? 'max-w-[66rem]' : 'max-w-lg',
            className,
          )}
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <JobsDialogHeader
              titleId={titleId}
              title={title}
              description={description}
              descriptionId={descriptionId}
              {...(icon ? { icon } : {})}
              actions={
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
              }
              onClose={close}
            />
            {tabs}
            <div ref={contentRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
              {children}
            </div>
          </div>
          {showRail ? (
            <div
              id={railId}
              data-slot="jobs-dialog-rail"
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
