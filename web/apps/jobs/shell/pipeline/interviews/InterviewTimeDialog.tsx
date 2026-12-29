import { useState, type FormEvent } from 'react';
import { CalendarClockIcon } from 'lucide-react';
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
  const { schedule, reload } = useInterviewEvents();
  const { push: toast } = useToast();
  const [value, setValue] = useState(() =>
    event.startsAt ? localNowValue(new Date(event.startsAt)) : '',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const stale = current.updatedAt !== event.updatedAt;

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
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={(form) => void submit(form)}>
        <div className="jobs-dialog__body grid gap-3">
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
        </div>
        <div className="jobs-dialog__foot">
          <PipelineDialogCancel />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={busy}
            disabled={!value || stale}
          >
            {event.startsAt ? 'Save new time' : 'Save to calendar'}
          </Button>
        </div>
      </form>
    </PipelineDialog>
  );
}
