import { useState } from 'react';
import {
  CheckIcon,
  ChevronDownIcon,
  Clock3Icon,
  CopyIcon,
  ExternalLinkIcon,
  Loader2Icon,
  MailIcon,
  SendIcon,
  SparklesIcon,
  UserRoundIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { actOnFollowUp, type FollowUpQueueItem } from '@jobs/shell/jobs/data/featuresApi';
import { contractTypeLabel, employmentTypeLabel } from '@jobs/shell/jobs/data/jobLabels';
import { followUpDue, interviewWhen } from './trackerSignals';

const CADENCE_LABELS: Record<string, string> = {
  explicit_reminder: 'Scheduled follow-up',
  post_interview_thank_you: 'Post-interview thank you',
  applied_fast_checkin_3d: '3-day fast check-in',
  applied_checkin_7d: '7-day check-in',
  applied_checkin_14d: '14-day gentle nudge',
  interview_awaiting_reply: 'Awaiting round update',
  offer_checkin: 'Offer clarification',
  in_progress_incomplete: 'In progress · finish applying',
  saved_lead_unapplied: 'Saved lead · apply next',
  contact_follow_up: 'Contact follow-up',
};

export function followUpTarget(item: FollowUpQueueItem) {
  if (
    item.targetType === 'contact' ||
    (!item.targetType && item.contactId && !item.applicationId)
  ) {
    return {
      targetType: 'contact' as const,
      ...(item.contactId ? { contactId: item.contactId } : {}),
    };
  }
  return { targetType: 'application' as const, applicationId: item.applicationId };
}

export function itemKey(item: FollowUpQueueItem): string {
  return (
    item.id ||
    `${item.targetType ?? 'application'}:${item.applicationId || item.contactId}:${item.cadenceKind}`
  );
}

type Operation = 'polish_ai' | 'done' | 'snooze' | 'log_outreach';

function linkedInProfile(value: string | undefined) {
  const url = safeExternalUrl(value);
  if (!url) return null;
  const { protocol, hostname } = new URL(url);
  return protocol === 'https:' &&
    (hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com'))
    ? url
    : null;
}

export function FollowUpRow({
  item,
  onRemove,
  onOpen,
  onChange,
  onCompose,
}: {
  item: FollowUpQueueItem;
  onRemove: () => void;
  onOpen: (() => void) | undefined;
  onChange: (item: FollowUpQueueItem) => void;
  onCompose: () => void;
}) {
  const { push } = useToast();
  const [pending, setPending] = useState<Operation | null>(null);
  const [confirmOutreach, setConfirmOutreach] = useState(false);
  const [preview, setPreview] = useState(false);
  const busy = pending !== null;
  const linkedIn = linkedInProfile(item.linkedinUrl);
  const cadence = CADENCE_LABELS[item.cadenceKind] ?? item.cadenceKind;
  const recipient = [item.recipientName, item.recipientEmail].filter(Boolean).join(' · ');
  const typeTag = item.contractType
    ? contractTypeLabel(item.contractType)
    : item.employmentType
      ? employmentTypeLabel(item.employmentType)
      : '';
  const due = item.dueAt && interviewWhen(item.dueAt) ? item.dueAt : null;

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(`${item.suggestedSubject}\n\n${item.suggestedBody}`);
      push('Follow-up draft copied.', 'good');
    } catch {
      setPreview(true);
      push('Could not copy automatically. Select the draft text to copy it.', 'bad');
    }
  }

  function openLinkedIn() {
    if (!linkedIn) return;
    setConfirmOutreach(true);
    void (async () => {
      try {
        await navigator.clipboard.writeText(item.suggestedBody);
        push('Draft copied. Confirm here after you send it.', 'info');
      } catch {
        setPreview(true);
        push('Clipboard unavailable. Copy the message from the preview.', 'bad');
      }
    })();
    window.open(linkedIn, '_blank', 'noopener,noreferrer');
  }

  async function run(action: Operation) {
    if (busy) return;
    setPending(action);
    try {
      const result = await actOnFollowUp(
        action === 'polish_ai'
          ? {
              action,
              subject: item.suggestedSubject,
              body: item.suggestedBody,
              jobTitle: item.jobTitle,
              company: item.company,
            }
          : {
              action,
              ...followUpTarget(item),
              ...(item.dueAt && item.applicationId && (action === 'done' || action === 'snooze')
                ? { dueAt: item.dueAt }
                : {}),
              ...(action === 'snooze' ? { snoozeDays: 3 } : {}),
              ...(action === 'done' ? { note: `Completed ${cadence}` } : {}),
              ...(action === 'log_outreach'
                ? { channel: 'linkedin', note: item.suggestedBody.slice(0, 300), followUpDays: 5 }
                : {}),
            },
      );
      if (!result.ok || !result.data?.ok) {
        push(
          (!result.ok && result.error) || 'Could not save this update. Please try again.',
          'bad',
        );
        return;
      }
      if (action === 'polish_ai') {
        const data = result.data;
        onChange({
          ...item,
          suggestedSubject: data.subject || item.suggestedSubject,
          suggestedBody: data.body || item.suggestedBody,
        });
        setPreview(true);
        push(
          data.polished
            ? 'Draft polished. Review it before sending.'
            : 'Showing the original draft. Connect an AI key in Settings to polish it.',
          data.polished ? 'good' : 'info',
        );
        return;
      }
      onRemove();
      push(
        action === 'log_outreach'
          ? 'LinkedIn outreach recorded. Check in again in 5 days.'
          : action === 'snooze'
            ? 'Follow-up snoozed for 3 days.'
            : 'Follow-up marked done.',
        'good',
      );
    } catch {
      push('Could not update this follow-up. Please try again.', 'bad');
    } finally {
      setPending(null);
    }
  }

  return (
    <li className="grid min-w-0 gap-2.5 px-3 py-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] font-semibold text-ink">
              {item.jobTitle} · {item.company}
            </span>
            {item.leadPriority === 'high' ? (
              <span className="rounded bg-warn/15 px-1.5 py-0.5 text-warn">High priority</span>
            ) : null}
            {typeTag ? (
              <span className="rounded bg-panel2 px-1.5 py-0.5 text-ink2">{typeTag}</span>
            ) : null}
          </div>
          {recipient ? (
            <span className="flex min-w-0 items-center gap-1.5 text-ink2">
              <UserRoundIcon className="h-3 w-3 shrink-0" aria-hidden />
              {recipient}
            </span>
          ) : null}
        </div>
        <span className={item.priority === 1 ? 'font-medium text-warn' : 'text-ink2'}>
          {due ? (
            <time dateTime={due} title={interviewWhen(due)}>
              {followUpDue(due)}
            </time>
          ) : (
            cadence
          )}
        </span>
      </div>
      <p className="text-ink2">
        {item.reason}
        {!due && item.daysWaiting > 0 && !item.reason.includes(`${item.daysWaiting}d`)
          ? ` · ${item.daysWaiting}d waiting`
          : null}
      </p>
      <div className="min-w-0 rounded-md bg-[var(--jobs-muted-fill)]">
        <button
          tabIndex={0}
          type="button"
          aria-expanded={preview}
          onClick={() => setPreview(!preview)}
          className="flex w-full min-w-0 items-center gap-2 px-2.5 py-2 text-start text-ink2 hover:text-ink"
        >
          <MailIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className={preview ? 'min-w-0 flex-1 font-medium' : 'flex-1 truncate'}>
            {item.suggestedSubject || 'Message draft'}
          </span>
          <span className="text-[12px]">{preview ? 'Hide draft' : 'Preview'}</span>
          <ChevronDownIcon
            aria-hidden
            className={preview ? 'h-3.5 w-3.5 rotate-180' : 'h-3.5 w-3.5'}
          />
        </button>
        {preview ? (
          <p className="select-text whitespace-pre-wrap border-t border-edge px-3 py-2 leading-relaxed text-ink">
            {item.suggestedBody}
          </p>
        ) : null}
      </div>
      {confirmOutreach ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-edge p-2">
          <span className="min-w-0 flex-1 basis-48 text-ink">
            Sent on LinkedIn? Log it to schedule a check-in in 5 days.
          </span>
          <Button
            size="xs"
            variant="quiet"
            disabled={busy}
            onClick={() => setConfirmOutreach(false)}
          >
            Not sent
          </Button>
          <Button
            size="xs"
            variant="primary"
            disabled={busy}
            onClick={() => void run('log_outreach')}
          >
            I sent it
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant="primary" disabled={busy} onClick={onCompose}>
          <SendIcon className="h-3 w-3" aria-hidden />
          Draft email
        </Button>
        <Button size="xs" variant="quiet" disabled={busy} onClick={() => void copyDraft()}>
          <CopyIcon className="h-3 w-3" aria-hidden />
          Copy
        </Button>
        <Button size="xs" variant="quiet" disabled={busy} onClick={() => void run('polish_ai')}>
          {pending === 'polish_ai' ? (
            <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
          ) : (
            <SparklesIcon className="h-3 w-3" aria-hidden />
          )}
          Polish
        </Button>
        {linkedIn ? (
          <Button size="xs" variant="quiet" disabled={busy} onClick={openLinkedIn}>
            <ExternalLinkIcon className="h-3 w-3" aria-hidden />
            Copy &amp; LinkedIn
          </Button>
        ) : null}
        {onOpen ? (
          <Button size="xs" variant="quiet" onClick={onOpen}>
            Open role
          </Button>
        ) : null}
        <span className="ms-auto flex items-center gap-1">
          <Button size="xs" variant="quiet" disabled={busy} onClick={() => void run('snooze')}>
            <Clock3Icon className="h-3 w-3" aria-hidden />
            Snooze 3d
          </Button>
          <Button size="xs" variant="quiet" disabled={busy} onClick={() => void run('done')}>
            {pending === 'done' ? (
              <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
            ) : (
              <CheckIcon className="h-3 w-3" aria-hidden />
            )}
            Done
          </Button>
        </span>
      </div>
    </li>
  );
}
