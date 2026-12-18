import { CalendarPlus, ExternalLink, Mail, MessageSquare, Phone, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import { actOnFollowUp } from '@jobs/shell/jobs/data/featuresApi';
import type { FollowUpHistoryItem } from '@jobs/shell/jobs/data/followUpsHistoryApi';

const CHANNEL_LABELS: Record<string, string> = {
  email: 'Email',
  linkedin: 'LinkedIn',
  call: 'Call',
  outreach: 'Outreach',
  reminder: 'Reminder done',
  note: 'Follow-up note',
  meeting: 'Meeting',
  touch: 'Touchpoint',
};

function formatShortDate(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function FollowUpHistoryRow({
  item,
  onOpenApplication,
  onScheduledFollowUp,
}: {
  item: FollowUpHistoryItem;
  onOpenApplication?: (applicationId: string) => void;
  onScheduledFollowUp: () => void;
}) {
  const { push } = useToast();
  const [scheduling, setScheduling] = useState(false);

  const channelKey = (item.channel || item.kind || 'note').toLowerCase();
  const channelLabel = CHANNEL_LABELS[channelKey] || channelKey;
  const ChannelIcon =
    channelKey === 'email' ? Mail : channelKey === 'call' ? Phone : MessageSquare;

  async function scheduleAgain(days: number) {
    if (scheduling) return;
    setScheduling(true);
    try {
      const targetType = item.targetType === 'contact' ? 'contact' : 'application';
      const res = await actOnFollowUp({
        action: 'snooze',
        targetType,
        ...(item.applicationId ? { applicationId: item.applicationId } : {}),
        ...(item.contactId ? { contactId: item.contactId } : {}),
        snoozeDays: days,
        jobTitle: item.jobTitle,
        company: item.company,
      });
      if (!res.ok) {
        push(res.error || 'Could not schedule follow-up.', 'bad');
        return;
      }
      push(`Follow-up scheduled for +${days} days.`, 'good');
      onScheduledFollowUp();
    } catch {
      push('Could not schedule follow-up.', 'bad');
    } finally {
      setScheduling(false);
    }
  }

  return (
    <li className="grid min-w-0 gap-2 px-3 py-3 text-[length:var(--fs-xs)] [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded bg-good/15 px-1.5 py-0.5 font-medium text-good">
              <ChannelIcon className="h-3 w-3 shrink-0" aria-hidden />
              {channelLabel}
            </span>
            <span className="text-[13px] font-semibold text-ink">
              {item.jobTitle || item.recipientName || 'Follow-up'}
              {item.company ? ` · ${item.company}` : ''}
            </span>
            {item.direction === 'inbound' ? (
              <span className="rounded bg-panel2 px-1.5 py-0.5 text-ink2">Inbound</span>
            ) : null}
          </div>
          {item.recipientName || item.recipientEmail ? (
            <span className="flex items-center gap-1.5 text-ink2">
              <UserRound className="h-3 w-3 shrink-0" aria-hidden />
              {[item.recipientName, item.recipientEmail].filter(Boolean).join(' · ')}
            </span>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-0.5 text-right text-ink3">
          <time dateTime={item.occurredAt} title={new Date(item.occurredAt).toLocaleString()}>
            {formatShortDate(item.occurredAt)}
          </time>
          {item.followUpAt ? (
            <span className="text-[11px] text-ink2">
              Next: {formatShortDate(item.followUpAt)}
            </span>
          ) : null}
        </div>
      </div>

      {item.note ? (
        <p className="whitespace-pre-wrap leading-relaxed text-ink2">{item.note}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        {item.applicationId && onOpenApplication ? (
          <Button
            size="xs"
            variant="quiet"
            onClick={() => onOpenApplication(item.applicationId!)}
          >
            Open role
          </Button>
        ) : null}
        {item.applyUrl && /^https?:\/\//i.test(item.applyUrl) ? (
          <a
            href={item.applyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-6 items-center gap-1 rounded px-2 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:bg-panel2 hover:text-ink"
          >
            <ExternalLink className="h-3 w-3" aria-hidden />
            Posting
          </a>
        ) : null}
        {(item.applicationId || item.contactId) ? (
          <span className="ml-auto flex items-center gap-1">
            <Button
              size="xs"
              variant="quiet"
              disabled={scheduling}
              onClick={() => void scheduleAgain(3)}
            >
              <CalendarPlus className="h-3 w-3" aria-hidden />
              Follow up +3d
            </Button>
            <Button
              size="xs"
              variant="quiet"
              disabled={scheduling}
              onClick={() => void scheduleAgain(7)}
            >
              +7d
            </Button>
          </span>
        ) : null}
      </div>
    </li>
  );
}
