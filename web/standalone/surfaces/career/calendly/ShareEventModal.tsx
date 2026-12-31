import { useId } from 'react';
import { CopyIcon } from 'lucide-react';
import { Btn } from '@linearbits/design/ui/formControls';
import { DialogFooter, DialogHeader, SectionedDialog } from '@linearbits/design/ui/SectionedDialog';
import type { CalendlyEventType } from '@/platform';
import { publicBookingUrl, durationLabel } from './calendlyUi';
import { useCopyFeedback } from '../../../hooks/useCopyFeedback';

export function ShareEventModal({
  open,
  eventType,
  onClose,
}: {
  open: boolean;
  eventType: CalendlyEventType | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const { copied, copy } = useCopyFeedback();

  if (!open || !eventType) return null;
  const bookingUrl = publicBookingUrl(eventType.publicToken);

  return (
    <SectionedDialog open onClose={onClose} size="large" labelledBy={titleId}>
      <DialogHeader
        id={titleId}
        title={`Share ${eventType.title}`}
        description={`${durationLabel(eventType.durationMinutes)} scheduling link`}
        onClose={onClose}
        closeLabel="Close share options"
      />
      <div className="space-y-3 p-4 text-xs">
        <label className="block space-y-1">
          <span className="font-medium text-foreground-light">Booking link</span>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={bookingUrl}
              className="flex-1 rounded-md border border-border-default bg-surface-200 px-2.5 py-1.5 text-sm text-foreground"
            />
            <Btn type="button" onClick={() => void copy(bookingUrl)}>
              <CopyIcon className="mr-1.5 size-3.5" />
              {copied ? 'Copied' : 'Copy'}
            </Btn>
          </div>
        </label>
      </div>
      <DialogFooter className="flex justify-end px-4 py-3">
        <Btn type="button" variant="ghost" onClick={onClose}>
          Close
        </Btn>
      </DialogFooter>
    </SectionedDialog>
  );
}
