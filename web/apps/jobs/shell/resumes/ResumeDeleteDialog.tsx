import { AlertTriangleIcon, Trash2Icon } from 'lucide-react';
import { Btn } from '@linearbits/sdk/ui';
import { JobsDialog } from '@jobs/shell/components/JobsDialog';
import { DELETED_RESUME_RETENTION_DAYS } from './data/resumesApi';
import type { ResumeDeleteTarget } from './useResumeStudioRouting';

export function ResumeDeleteDialog({
  target,
  deleting,
  error,
  recoverable,
  onCancel,
  onConfirm,
}: {
  target: ResumeDeleteTarget | null;
  deleting: boolean;
  error: string;
  /** Saved to the account: it waits in Recently deleted. A device-only draft is gone for good. */
  recoverable: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!target) return null;

  return (
    <JobsDialog
      open
      size="small"
      role="alertdialog"
      hue="rose"
      icon={Trash2Icon}
      title="Delete résumé?"
      subtitle={recoverable ? 'Moves to Recently deleted' : 'Permanent on this device'}
      busy={deleting}
      loading={deleting}
      onClose={onCancel}
      footer={
        <>
          <Btn variant="quiet" size="sm" onClick={onCancel} disabled={deleting}>
            Cancel
          </Btn>
          <Btn variant="danger" size="sm" onClick={onConfirm} loading={deleting}>
            <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
            {deleting ? 'Deleting…' : 'Delete'}
          </Btn>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-[length:var(--fs-sm)] leading-relaxed text-ink2">
          {recoverable
            ? `“${target.title}” moves to Recently deleted with its edits and tailored versions. You can restore it for ${DELETED_RESUME_RETENTION_DAYS} days.`
            : `This permanently deletes “${target.title}”, its edits, and its tailored versions from this device. This can’t be undone.`}
        </p>
        {error ? (
          <div className="flex items-center gap-2 rounded-lg border border-bad/30 bg-badbg px-3 py-2 text-bad">
            <AlertTriangleIcon className="h-4 w-4 shrink-0" aria-hidden />
            <p role="alert" className="text-[length:var(--fs-xs)]">
              {error}
            </p>
          </div>
        ) : null}
      </div>
    </JobsDialog>
  );
}
