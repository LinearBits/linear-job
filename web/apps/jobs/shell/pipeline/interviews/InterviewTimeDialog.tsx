import { useId, useRef, useState, type FormEvent } from 'react';
import { CalendarClockIcon } from 'lucide-react';
import { DialogShortcutHint, QuickFillChips } from '@linearbits/design/ui/DialogStudio';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { PipelineDialog, PipelineDialogCancel } from '../PipelineDialog';
import { localNowValue } from '../applications/ApplicationContactHelpers';
import { useInterviewEvents } from './interviewEventsStore';

export function InterviewTimeDialog({
  event,
  current,
  onClose,
}: {
  event: InterviewEvent;
  current: InterviewEvent;
  onClose: () => void;
}) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const { schedule, reload } = useInterviewEvents();
  const { push: toast } = useToast();
  const [value, setValue] = useState(() =>
    event.startsAt ? localNowValue(new Date(event.startsAt)) : '',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const stale = current.updatedAt !== event.updatedAt;
  const quickSlot = (daysAhead: number, hour: number) => {
    const slot = new Date();
    slot.setDate(slot.getDate() + daysAhead);
    slot.setHours(hour, 0, 0, 0);
    return localNowValue(slot);
  };

  const submit = async (form: FormEvent<HTMLFormElement>) => {
    form.preventDefault();
    if (busy || stale) return;
    const start = new Date(value);
    if (!(start.getTime() > Date.now()) || localNowValue(start) !== value) {
      setError('Choose a valid future time in your time zone.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await schedule(event, start.toISOString(), timezone);
      toast(event.startsAt ? 'Interview rescheduled.' : 'Interview scheduled.', 'info');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this interview.');
      void reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <PipelineDialog
      title={event.startsAt ? 'Reschedule interview' : 'Schedule interview'}
      description={event.title}
      icon={CalendarClockIcon}
      hue="amber"
      loading={busy}
      onClose={onClose}
      onSubmitShortcut={() => {
        if (!busy && value && !stale) formRef.current?.requestSubmit();
      }}
      busy={busy}
      shortcutHint={<DialogShortcutHint label="to save" />}
      footer={
        <>
          <PipelineDialogCancel />
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="sm"
            loading={busy}
            disabled={!value || stale}
          >
            {event.startsAt ? 'Save new time' : 'Save to calendar'}
          </Button>
        </>
      }
    >
      <form ref={formRef} id={formId} onSubmit={(form) => void submit(form)} className="grid gap-3">
          <div className="grid gap-1.5">
            <label className="grid gap-1.5 text-sm font-medium text-ink">
              Interview date and time
              <input
                autoFocus
                required
                type="datetime-local"
                min={localNowValue()}
                value={value}
                onChange={(input) => setValue(input.target.value)}
                disabled={busy}
                className="h-10 w-full min-w-0 rounded-theme border border-edge bg-panel px-3 text-ink focus:border-edge2"
              />
            </label>
            <QuickFillChips
              label="Quick interview times"
              activeValue={value}
              onPick={setValue}
              disabled={busy}
              options={[
                { label: 'Tomorrow 10:00', value: quickSlot(1, 10) },
                { label: 'Tomorrow 14:00', value: quickSlot(1, 14) },
                { label: '+2d 10:00', value: quickSlot(2, 10) },
                { label: '+3d 14:00', value: quickSlot(3, 14) },
              ]}
            />
          </div>
          <p className="text-xs text-ink2">
            {timezone.replace(/_/g, ' ')} · Save the agreed time to your Jobs calendar. Send any
            changes to the recruiter by email.
          </p>
          {stale || error ? (
            <p role="alert" className="text-sm text-ink">
              {stale
                ? 'This interview changed in another tab. Close this window to see the latest time.'
                : error}
            </p>
          ) : null}
      </form>
    </PipelineDialog>
  );
}
