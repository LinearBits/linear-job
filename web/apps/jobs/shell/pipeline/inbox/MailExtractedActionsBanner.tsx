import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  BellPlusIcon,
  CalendarPlusIcon,
  DollarSignIcon,
  ExternalLinkIcon,
  SparklesIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  applyMailExtractedAction,
  getMailExtractedActions,
  type ExtractedMailActions,
} from '@jobs/shell/jobs/data/featuresApi';

export function MailExtractedActionsBanner({
  threadId,
  applicationId,
  onApplied,
}: {
  threadId: string;
  applicationId?: string | undefined;
  onApplied?: () => void;
}) {
  const runtime = useAppRuntime();
  const { push } = useToast();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [doneByThread, setDoneByThread] = useState<{ threadId: string; action: string } | null>(
    null,
  );
  const doneAction = doneByThread?.threadId === threadId ? doneByThread.action : null;

  const extractedQuery = useQuery(
    {
      queryKey: ['jobs', 'mail-extracted-actions', threadId],
      queryFn: () => getMailExtractedActions(threadId),
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const extracted: ExtractedMailActions | null = extractedQuery.data ?? null;

  if (!extracted) return null;
  const hasSignals =
    Boolean(extracted.detectedKind) ||
    extracted.meetingUrls.length > 0 ||
    extracted.dateHints.length > 0 ||
    extracted.compHints.length > 0 ||
    Boolean(extracted.deadlineSummary);
  if (!hasSignals) return null;

  const triggerAction = async (
    action: 'schedule_interview' | 'add_deadline_reminder' | 'log_offer',
  ) => {
    if (!applicationId) {
      push('Link this email thread to an application first using the Link button above.', 'info');
      return;
    }
    setBusyAction(action);
    const res = await applyMailExtractedAction(threadId, { action });
    setBusyAction(null);
    if (!res.ok) {
      push(res.error || 'Could not apply email action.', 'bad');
      return;
    }
    setDoneByThread({ threadId, action });
    if (action === 'schedule_interview') {
      push('Interview round added to application prep & loop tracker.', 'good');
    } else if (action === 'add_deadline_reminder') {
      push('Follow-up deadline reminder added to application.', 'good');
    } else {
      push('Offer logged to application & Offer Comparison.', 'good');
    }
    onApplied?.();
  };

  return (
    <div
      role="region"
      aria-label="Detected email actions"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--jh-line)] bg-[var(--jh-soft)]/50 px-3 py-2 text-[12px]"
      data-hue="indigo"
    >
      {/* A real basis, so on a phone the buttons wrap under the text instead of squeezing it. */}
      <div className="min-w-0 flex-[1_1_14rem] space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
          <SparklesIcon className="h-3.5 w-3.5 text-[var(--jh-ink)]" aria-hidden />
          <span>
            {extracted.detectedKind === 'interview_invite'
              ? `Detected interview details${extracted.roundName ? `: ${extracted.roundName}` : ''}`
              : extracted.detectedKind === 'offer'
                ? 'Detected offer / compensation terms'
                : extracted.detectedKind === 'assessment_invite'
                  ? 'Detected assessment / technical step'
                  : 'Detected deadline or scheduling cue'}
          </span>
          {extracted.compHints.length > 0 ? (
            <span className="rounded-full bg-panel px-2 py-0.5 text-[11px] font-medium text-ink2">
              {extracted.compHints[0]}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink2">
          {extracted.dateHints.length > 0 ? (
            <span>Date cues: {extracted.dateHints.slice(0, 2).join(', ')}</span>
          ) : null}
          {extracted.deadlineSummary ? <span>{extracted.deadlineSummary}</span> : null}
          {extracted.meetingUrls.slice(0, 1).map((u) => (
            <a
              key={u}
              href={u}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-[var(--jh-ink)] hover:underline"
            >
              Join link <ExternalLinkIcon className="h-3 w-3" aria-hidden />
            </a>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {extracted.detectedKind === 'interview_invite' || extracted.meetingUrls.length > 0 ? (
          <Button
            size="xs"
            variant="primary"
            disabled={busyAction !== null}
            onClick={() => void triggerAction('schedule_interview')}
          >
            <CalendarPlusIcon className="h-3 w-3" aria-hidden />
            {doneAction === 'schedule_interview' ? 'Added to loop' : 'Sync interview round'}
          </Button>
        ) : null}
        {extracted.detectedKind === 'offer' || extracted.compHints.length > 0 ? (
          <Button
            size="xs"
            variant="primary"
            disabled={busyAction !== null}
            onClick={() => void triggerAction('log_offer')}
          >
            <DollarSignIcon className="h-3 w-3" aria-hidden />
            {doneAction === 'log_offer' ? 'Offer logged' : 'Log offer'}
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="quiet"
          disabled={busyAction !== null}
          onClick={() => void triggerAction('add_deadline_reminder')}
        >
          <BellPlusIcon className="h-3 w-3" aria-hidden />
          {doneAction === 'add_deadline_reminder' ? 'Reminder set' : 'Add reminder'}
        </Button>
      </div>
    </div>
  );
}
