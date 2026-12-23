import type { ReactNode } from 'react';
import { BriefcaseIcon, Clock3Icon, HourglassIcon, StarIcon } from 'lucide-react';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import type { JobsHue } from '@jobs/design/jobsHue';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { PIPELINE_STAGES, statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { messageTime, shortWhen } from './mailText';
import { ACTION_MAIL_LABELS, MAIL_LABEL_HUE, MailAvatar, MailLabelChip } from './mailUi';

/** One list row, whatever its source: apply mail, an employer conversation, or an update. */
export interface InboxRowModel {
  key: string;
  source: 'mail' | 'first-party' | 'update';
  /** The thread id (mail / first-party), or `update:<id>`. */
  id: string;
  who: string;
  subject: string;
  preview?: string | undefined;
  at: string;
  unread: number;
  label?: string | undefined;
  tagged?: boolean;
  starred?: boolean;
  snoozedUntil?: string | undefined;
  /** Days waiting on their reply, when the newest message is the candidate's. */
  waitingDays?: number | null;
  role?: { title: string; company: string; status: string } | null;
  count?: number | undefined;
  draft?: boolean;
  avatarName?: string | undefined;
  avatarIcon: ReactNode;
  badge?: { text: string; hue: JobsHue } | null;
}

/** "3h ago" within the week, then the date ("Oct 2", or "Oct 2, 2025" from another year). */
function rowTime(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  if (now - at < 7 * 86_400_000) return relativeTime(iso);
  const date = new Date(at);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  });
}

export function stageHue(status: string | undefined): JobsHue | undefined {
  if (!status) return undefined;
  if (status === 'rejected' || status === 'withdrawn') return undefined;
  return PIPELINE_STAGES.find((stage) => stage.statuses.includes(status as ApplicationStatus))?.hue;
}

export function InboxRow({
  row,
  active,
  checked,
  selectable,
  onOpen,
  onCheck,
  onStar,
}: {
  row: InboxRowModel;
  active: boolean;
  checked: boolean;
  selectable: boolean;
  onOpen: () => void;
  onCheck: (checked: boolean, shiftKey: boolean) => void;
  onStar?: (() => void) | undefined;
}) {
  const unread = row.unread > 0;
  const hue = row.label ? MAIL_LABEL_HUE[row.label] : undefined;
  return (
    <div
      className="mx-row"
      data-unread={unread ? '' : undefined}
      data-checked={checked ? '' : undefined}
      data-hue={unread ? hue : undefined}
      aria-current={active ? true : undefined}
      onClick={onOpen}
    >
      <span className="mx-row__lead">
        <MailAvatar name={row.avatarName} fallback={row.avatarIcon} />
        {selectable ? (
          <label className="mx-row__check" onClick={(event) => event.stopPropagation()}>
            <span className="sr-only">
              Select {row.who}: {row.subject}
            </span>
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) =>
                onCheck(event.target.checked, (event.nativeEvent as MouseEvent).shiftKey === true)
              }
            />
          </label>
        ) : null}
      </span>
      <button
        tabIndex={0}
        type="button"
        data-inbox-key={row.key}
        className="mx-row__main min-w-0 text-left outline-none"
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        <span className="mx-row__top">
          <span className="mx-row__who" title={row.who}>
            {row.who}
          </span>
          {row.count && row.count > 1 ? (
            // A bare "7" beside a name read as part of it, and as just "seven" aloud.
            <span className="mx-row__count" title={`${row.count} messages`}>
              <span aria-hidden>{row.count}</span>
              <span className="sr-only">{row.count} messages</span>
            </span>
          ) : null}
          {row.draft ? <span className="text-[11px] font-semibold text-bad">Draft</span> : null}
          <time className="mx-row__time" dateTime={row.at} title={messageTime(row.at)}>
            {rowTime(row.at)}
          </time>
          {unread ? <span className="sr-only">{row.unread} unread</span> : null}
        </span>
        <span
          className="mx-row__line"
          title={row.preview ? `${row.subject} — ${row.preview}` : row.subject}
        >
          <span className="mx-row__subject">{row.subject}</span>
          {row.preview ? <span> — {row.preview}</span> : null}
        </span>
        <span className="mx-row__meta">
          {row.badge ? (
            <span className="mx-chip" data-hue={row.badge.hue}>
              {row.badge.text}
            </span>
          ) : null}
          <MailLabelChip label={row.label} tagged={Boolean(row.tagged)} />
          {row.label && ACTION_MAIL_LABELS.has(row.label) && unread ? (
            <span className="mx-chip" data-hue="orange">
              Needs you
            </span>
          ) : null}
          {row.role ? (
            <span
              className="mx-chip mx-chip--quiet max-w-[13rem]"
              title={`${row.role.title} · ${row.role.company}`}
            >
              <BriefcaseIcon className="h-3 w-3 shrink-0" aria-hidden />
              <span className="truncate">{row.role.company || row.role.title}</span>
              {row.role.status ? (
                <>
                  <span
                    aria-hidden
                    className="mx-chip__dot"
                    data-hue={stageHue(row.role.status)}
                    style={{
                      background: stageHue(row.role.status) ? 'var(--jh)' : 'var(--text-3)',
                    }}
                  />
                  <span className="sr-only">
                    {statusLabel(row.role.status as ApplicationStatus)}
                  </span>
                </>
              ) : null}
            </span>
          ) : null}
          {row.snoozedUntil ? (
            <span className="mx-chip" data-hue="violet">
              <Clock3Icon className="h-3 w-3" aria-hidden />
              {shortWhen(row.snoozedUntil)}
            </span>
          ) : null}
          {row.waitingDays != null && row.waitingDays >= 1 ? (
            <span className="mx-chip" data-hue={row.waitingDays >= 5 ? 'orange' : undefined}>
              <HourglassIcon className="h-3 w-3" aria-hidden />
              Waiting {row.waitingDays}d
            </span>
          ) : null}
        </span>
      </button>
      {onStar ? (
        <button
          tabIndex={0}
          type="button"
          className="mx-star self-start"
          data-hue="amber"
          aria-pressed={Boolean(row.starred)}
          aria-label={row.starred ? `Unstar ${row.subject}` : `Star ${row.subject}`}
          onClick={(event) => {
            event.stopPropagation();
            onStar();
          }}
        >
          <StarIcon aria-hidden />
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}
