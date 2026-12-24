import { useId, useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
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
  onClose,
  className,
  children,
  dirty,
  discardBody,
  busy = false,
}: GuardedCloseProps & {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const panel = useGuardedClose(onClose, { dirty, discardBody, busy });
  const close = () => void panel.close();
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
          className="jobs-dialog-backdrop fixed inset-0 cursor-default"
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          className={cn(
            'jobs-dialog relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-lg flex-col overflow-y-auto overscroll-contain',
            className,
          )}
        >
          <JobsDialogHeader
            titleId={titleId}
            title={title}
            description={description}
            descriptionId={descriptionId}
            {...(icon ? { icon } : {})}
            onClose={close}
          />
          {children}
        </div>
      </div>
    </PanelContext.Provider>
  );
}
