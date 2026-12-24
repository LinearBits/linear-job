import { useId, useRef, type ReactNode } from 'react';
import { XIcon, type LucideIcon } from 'lucide-react';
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
  onClose,
  children,
  footer,
  size = 'md',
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
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof SHEET_WIDTH;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const subtitleId = useId();
  const panel = useGuardedClose(onClose, { dirty, discardBody, busy });
  const close = () => void panel.close();
  useFocusTrap(true, panelRef, { onEscape: close });
  useBodyScrollLock(true);

  return (
    <PanelContext.Provider value={panel}>
      <div className="fixed inset-0 z-[70] flex justify-end sm:p-2">
        <button
          type="button"
          aria-label="Close"
          tabIndex={-1}
          onClick={close}
          className="jobs-dialog-backdrop absolute inset-0 cursor-default"
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={subtitle ? subtitleId : undefined}
          data-hue={hue}
          className={cn(
            'jobs-dialog relative flex h-full w-full flex-col overflow-hidden border-border-default bg-surface-100 max-sm:rounded-none max-sm:border-0',
            SHEET_WIDTH[size],
          )}
        >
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
              {actions ? (
                <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1 self-center max-sm:order-last max-sm:basis-full max-sm:justify-end sm:gap-1.5">
                  {actions}
                </div>
              ) : null}
              <button
                tabIndex={0}
                type="button"
                onClick={close}
                aria-label="Close"
                className="sticky top-0 grid size-8 shrink-0 place-items-center self-start rounded-lg bg-surface-100 text-foreground-lighter transition hover:bg-surface-75 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45"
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
              actions={actions}
              onClose={close}
            />
          )}
          <div className="jobs-dialog__body min-h-0 flex-1 overflow-y-auto overscroll-contain bg-studio">
            {children}
          </div>
          {footer ? (
            <footer className="jobs-dialog__foot max-h-[30dvh] shrink-0 overflow-y-auto overscroll-contain border-t border-border-default bg-surface-75">
              {footer}
            </footer>
          ) : null}
        </div>
      </div>
    </PanelContext.Provider>
  );
}
