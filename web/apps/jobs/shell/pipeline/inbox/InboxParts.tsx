import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  Briefcase,
  ChevronDown,
  Clock3,
  ExternalLink,
  Hourglass,
  Inbox as InboxIcon,
  Mail,
  Send,
  Star,
  Tag,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import type { JobsHue } from '@jobs/design/jobsHue';
import { JOBS_PATHS, type InboxFolderParam } from '@jobs/jobsPaths';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import {
  APPLICATION_STATUSES,
  PIPELINE_STAGES,
  statusLabel,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { MAIL_LABEL_TEXT, type MailCounts } from './mailActionsApi';
import { MailPopover } from './MailPopover';
import {
  Linkified,
  OtpCopyChip,
  extractOtpCode,
  messageTime,
  shortWhen,
  splitQuoted,
} from './mailText';
import {
  ACTION_MAIL_LABELS,
  MAIL_LABEL_HUE,
  MOD_KEY_LABEL,
  MailAvatar,
  MailLabelChip,
  mailLabelText,
} from './mailUi';

export interface FolderDef {
  id: InboxFolderParam;
  label: string;
  icon: LucideIcon;
  hue?: JobsHue;
}

export const INBOX_FOLDERS: readonly FolderDef[] = [
  { id: 'inbox', label: 'Inbox', icon: InboxIcon, hue: 'sky' },
  { id: 'unread', label: 'Unread', icon: Mail, hue: 'indigo' },
  { id: 'starred', label: 'Starred', icon: Star, hue: 'amber' },
  { id: 'snoozed', label: 'Snoozed', icon: Clock3, hue: 'violet' },
  { id: 'awaiting', label: 'Waiting on reply', icon: Hourglass, hue: 'orange' },
  { id: 'sent', label: 'Sent', icon: Send, hue: 'teal' },
  { id: 'archived', label: 'Archived', icon: Archive },
  { id: 'trash', label: 'Trash', icon: Trash2, hue: 'rose' },
];

export function folderDef(id: InboxFolderParam): FolderDef {
  return INBOX_FOLDERS.find((folder) => folder.id === id) ?? INBOX_FOLDERS[0]!;
}

/** The count a folder shows, and whether it asks for attention. */
function folderCount(id: InboxFolderParam, counts: MailCounts, totalUnread: number) {
  switch (id) {
    case 'inbox':
      return { n: totalUnread, hot: totalUnread > 0 };
    case 'starred':
      return { n: counts.starred, hot: false };
    case 'snoozed':
      return { n: counts.snoozed, hot: false };
    case 'awaiting':
      return { n: counts.awaiting, hot: counts.awaiting > 0 };
    case 'trash':
      return { n: counts.trash, hot: false };
    default:
      return { n: 0, hot: false };
  }
}

/**
 * Every mail tag in one small popover (tags with mail first), so the folder
 * rail stays eight rows and the list keeps its width. `head` sits in the list
 * column's head; `chip` ends the folder strip on narrower screens.
 */
export function InboxTagFilter({
  label,
  counts,
  onLabel,
  variant,
}: {
  label: string;
  counts: MailCounts;
  onLabel: (label: string) => void;
  variant: 'head' | 'chip';
}) {
  const [open, setOpen] = useState(false);
  const keys = Object.keys(MAIL_LABEL_TEXT);
  const withMail = keys.filter((key) => (counts.labels[key] ?? 0) > 0 || key === label);
  const rest = keys.filter((key) => !withMail.includes(key));
  const pick = (key: string) => {
    onLabel(label === key ? '' : key);
    setOpen(false);
  };
  const option = (key: string) => {
    const n = counts.labels[key] ?? 0;
    return (
      <button
        key={key}
        type="button"
        data-hue={MAIL_LABEL_HUE[key]}
        aria-pressed={label === key}
        aria-current={label === key ? true : undefined}
        onClick={() => pick(key)}
        className="mx-folder"
      >
        <span aria-hidden className="mx-chip__dot ml-[0.3rem] mr-[0.2rem]" />
        <span className="mx-folder__label">{mailLabelText(key)}</span>
        {n > 0 ? (
          <span className={cn('mx-count', ACTION_MAIL_LABELS.has(key) && 'mx-count--hot')}>
            {n}
          </span>
        ) : null}
      </button>
    );
  };
  return (
    <MailPopover
      open={open}
      onClose={() => setOpen(false)}
      label="Filter by tag"
      align="right"
      className="max-h-[min(26rem,70dvh)] w-[15rem] overflow-y-auto"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          data-hue={label ? MAIL_LABEL_HUE[label] : undefined}
          aria-label={label ? `Tag: ${mailLabelText(label)}. Change tag filter` : 'Filter by tag'}
          title="Filter by tag"
          onClick={() => setOpen((value) => !value)}
          className={
            variant === 'chip'
              ? cn('mx-folder-chip', !label && 'mx-hue-neutral')
              : cn('mx-text-btn', label && 'text-ink')
          }
        >
          {label ? (
            <span aria-hidden className="mx-chip__dot" />
          ) : (
            <Tag aria-hidden className="text-ink3" />
          )}
          <span className="max-w-[8rem] truncate">{label ? mailLabelText(label) : 'Tags'}</span>
          <ChevronDown aria-hidden className="text-ink3" />
        </button>
      )}
    >
      <div role="group" aria-label="Tags" className="grid gap-px">
        {withMail.length === 0 ? (
          <p className="px-2 py-1 text-[11.5px] leading-snug text-ink3">
            Mail is tagged as it arrives: interviews, offers, assessments, and more.
          </p>
        ) : (
          withMail.map(option)
        )}
        {rest.length ? (
          <>
            <p className="mx-rail__heading mt-1.5">No mail yet</p>
            {rest.map(option)}
          </>
        ) : null}
        {label ? (
          <button type="button" className="mx-folder text-ink3" onClick={() => pick(label)}>
            <X className="mx-folder__icon" aria-hidden />
            <span className="mx-folder__label">Clear tag filter</span>
          </button>
        ) : null}
      </div>
    </MailPopover>
  );
}

/**
 * Folders. On wide screens a rail beside the list; below that, one scrolling
 * chip strip above it with the tag filter at its end (the host renders exactly
 * one of the two). Tags live in `InboxTagFilter`.
 */
export function InboxFolderNav({
  variant,
  folder,
  label,
  counts,
  totalUnread,
  onFolder,
  onLabel,
}: {
  variant: 'rail' | 'strip';
  folder: InboxFolderParam;
  label: string;
  counts: MailCounts;
  totalUnread: number;
  onFolder: (folder: InboxFolderParam) => void;
  onLabel: (label: string) => void;
}) {
  if (variant === 'strip') {
    return (
      <div className="mx-folder-bar">
        <nav aria-label="Mail folders" className="mx-folder-strip">
          {INBOX_FOLDERS.map((def) => {
            const { n, hot } = folderCount(def.id, counts, totalUnread);
            const Icon = def.icon;
            return (
              <button
                key={def.id}
                type="button"
                data-hue={def.hue}
                aria-current={folder === def.id && !label ? true : undefined}
                onClick={() => onFolder(def.id)}
                className={cn('mx-folder-chip', !def.hue && 'mx-hue-neutral')}
              >
                <Icon aria-hidden />
                {def.label}
                {n > 0 ? (
                  <span className={cn('mx-count', hot && 'mx-count--hot')}>
                    {n}
                    <span className="sr-only">{def.id === 'inbox' ? ' unread' : ''}</span>
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
        <InboxTagFilter label={label} counts={counts} onLabel={onLabel} variant="chip" />
      </div>
    );
  }

  return (
    <nav aria-label="Mail folders" className="mx-rail">
      {INBOX_FOLDERS.map((def) => {
        const { n, hot } = folderCount(def.id, counts, totalUnread);
        const Icon = def.icon;
        return (
          <button
            key={def.id}
            type="button"
            data-hue={def.hue}
            aria-current={folder === def.id && !label ? true : undefined}
            onClick={() => onFolder(def.id)}
            className="mx-folder"
          >
            <Icon className="mx-folder__icon" aria-hidden />
            <span className="mx-folder__label">{def.label}</span>
            {n > 0 ? (
              <span className={cn('mx-count', hot && 'mx-count--hot')}>
                {n}
                <span className="sr-only">{def.id === 'inbox' ? ' unread' : ''}</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}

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

function stageHue(status: string | undefined): JobsHue | undefined {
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
              <Briefcase className="h-3 w-3 shrink-0" aria-hidden />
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
              <Clock3 className="h-3 w-3" aria-hidden />
              {shortWhen(row.snoozedUntil)}
            </span>
          ) : null}
          {row.waitingDays != null && row.waitingDays >= 1 ? (
            <span className="mx-chip" data-hue={row.waitingDays >= 5 ? 'orange' : undefined}>
              <Hourglass className="h-3 w-3" aria-hidden />
              Waiting {row.waitingDays}d
            </span>
          ) : null}
        </span>
      </button>
      {onStar ? (
        <button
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
          <Star aria-hidden />
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

/** One message in a conversation, normalised across apply mail and employer messages. */
export interface ViewMessage {
  key: string;
  out: boolean;
  fromName: string;
  fromAddress?: string | undefined;
  to?: string | undefined;
  at: string;
  body: string;
  unread: boolean;
  label?: string | undefined;
  /** Delivery state of an employer-conversation reply, in words. */
  status?: string | undefined;
  /** The candidate's own forwarded copy (to their email), not a reply to the employer. */
  forwarded?: boolean | undefined;
}

export function MailMessageCard({
  message,
  collapsed,
  onExpand,
}: {
  message: ViewMessage;
  collapsed: boolean;
  onExpand: () => void;
}) {
  const [showQuoted, setShowQuoted] = useState(false);
  const { main, quoted } = splitQuoted(message.body);
  const otp = !message.out ? extractOtpCode(message.body) : null;
  const who = message.out ? 'You' : message.fromName || message.fromAddress || 'Sender';
  if (collapsed) {
    return (
      <div
        className="mx-msg"
        data-out={message.out ? '' : undefined}
        data-collapsed=""
        role="button"
        tabIndex={0}
        aria-label={`Show message from ${who}`}
        onClick={onExpand}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onExpand();
          }
        }}
      >
        <MailAvatar name={message.out ? 'You' : who} size="sm" />
        <div className="min-w-0">
          <div className="mx-msg__head">
            <span className="mx-msg__from">{who}</span>
            <span className="mx-msg__time">{messageTime(message.at)}</span>
          </div>
          <p className="mx-msg__snippet">
            {message.forwarded
              ? `Forwarded to ${message.to || 'your email'}`
              : main.replace(/\s+/g, ' ').slice(0, 180)}
          </p>
        </div>
      </div>
    );
  }
  return (
    <article className="mx-msg" data-out={message.out ? '' : undefined}>
      <MailAvatar name={message.out ? 'You' : who} size="md" />
      <div className="min-w-0">
        <div className="mx-msg__head">
          {message.unread ? (
            <>
              <span aria-hidden className="jobs-dot jobs-dot--accent" />
              <span className="sr-only">Unread</span>
            </>
          ) : null}
          <span className="mx-msg__from" title={message.fromAddress}>
            {who}
          </span>
          {message.out && message.to ? (
            <span className="mx-msg__addr">
              {message.forwarded ? 'forwarded to' : 'to'} {message.to}
            </span>
          ) : !message.out && message.fromAddress && message.fromAddress !== who ? (
            <span className="mx-msg__addr">{message.fromAddress}</span>
          ) : null}
          <span className="mx-msg__time">
            {message.status ? `${message.status} · ` : ''}
            <time dateTime={message.at}>{messageTime(message.at)}</time>
          </span>
        </div>
        {otp || message.label ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {otp ? <OtpCopyChip code={otp} /> : null}
            <MailLabelChip label={message.label} />
          </div>
        ) : null}
        <div className="mx-msg__body">{main ? <Linkified text={main} /> : '(empty)'}</div>
        {quoted ? (
          <>
            <button
              type="button"
              className="mx-quote-toggle mt-1 rounded px-1 text-[12px] font-bold tracking-widest text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
              aria-expanded={showQuoted}
              aria-label={showQuoted ? 'Hide quoted text' : 'Show quoted text'}
              onClick={() => setShowQuoted((value) => !value)}
            >
              •••
            </button>
            {showQuoted ? <div className="mx-quote">{quoted}</div> : null}
          </>
        ) : null}
      </div>
    </article>
  );
}

/**
 * The role a conversation is about, with its pipeline stage (changeable here)
 * and the way into the tracker; or, for an unlinked thread, a suggested role.
 */
export function RoleStrip({
  applicationId,
  title,
  company,
  status,
  jobId,
  onStage,
  onOpenJob,
  stageBusy,
  extra,
}: {
  applicationId: string;
  title: string;
  company: string;
  status: string;
  jobId?: string | undefined;
  onStage?: ((status: ApplicationStatus) => void) | undefined;
  onOpenJob?: ((jobId: string) => void) | undefined;
  stageBusy?: boolean;
  /** More links at the end of the strip (the portal login toggle). */
  extra?: ReactNode;
}) {
  const hue = stageHue(status);
  return (
    <div className="mx-role" data-hue={hue}>
      <Briefcase className="h-3.5 w-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
      <span
        className="mx-role__title text-ink"
        title={[title, company].filter(Boolean).join(' · ')}
      >
        <span className="font-semibold">{title || 'Untitled role'}</span>
        {company ? <span className="text-ink3"> · {company}</span> : null}
      </span>
      {onStage && status ? (
        // The select sits invisibly over the stage pill: phones force selects to
        // 16px, which made the pill the biggest thing in the strip.
        <span className="mx-stage relative cursor-pointer focus-within:ring-2 focus-within:ring-[var(--jh-glow,var(--accent))]">
          <span aria-hidden>{statusLabel(status as ApplicationStatus)}</span>
          <ChevronDown aria-hidden className="h-3 w-3 opacity-70" />
          <select
            aria-label="Pipeline stage"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            value={status}
            disabled={stageBusy}
            onChange={(event) => onStage(event.target.value as ApplicationStatus)}
          >
            {APPLICATION_STATUSES.map((value) => (
              <option key={value} value={value}>
                {statusLabel(value)}
              </option>
            ))}
          </select>
        </span>
      ) : status ? (
        <span className="mx-stage">{statusLabel(status as ApplicationStatus)}</span>
      ) : null}
      <Link
        to={`${JOBS_PATHS.pipeline}?app=${encodeURIComponent(applicationId)}`}
        className="mx-text-btn"
      >
        <ExternalLink aria-hidden />
        Open role
      </Link>
      {jobId && onOpenJob ? (
        <button type="button" className="mx-text-btn" onClick={() => onOpenJob(jobId)}>
          <Briefcase aria-hidden />
          View job
        </button>
      ) : null}
      {extra}
    </div>
  );
}

export function LinkSuggestion({
  title,
  company,
  busy,
  onLink,
  onDismiss,
}: {
  title: string;
  company: string;
  busy: boolean;
  onLink: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="mx-role" data-hue="sky">
      <Briefcase className="h-3.5 w-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
      <span className="mx-role__title text-ink2">
        Looks like <span className="font-semibold text-ink">{company}</span>
        {title ? ` · ${title}` : ''}
      </span>
      <button type="button" className="mx-text-btn" disabled={busy} onClick={onLink}>
        Link to this role
      </button>
      <button type="button" className="mx-icon-btn" aria-label="Not this role" onClick={onDismiss}>
        <X aria-hidden />
      </button>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['J / K', 'Next / previous conversation'],
  ['E', 'Archive (or move back to the inbox)'],
  ['S', 'Star'],
  ['B', 'Snooze'],
  ['L', 'Tag'],
  ['U', 'Mark unread'],
  ['#', 'Delete'],
  ['R', 'Reply'],
  ['X', 'Select'],
  ['C', 'Compose'],
  ['/', 'Search'],
  ['Esc', 'Close or clear selection'],
  [`${MOD_KEY_LABEL} ↵`, 'Send'],
];

export function InboxShortcutsList() {
  return (
    <div className="grid gap-1 p-1.5">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[12.5px]">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="contents">
            <dt className="flex gap-0.5">
              {keys.split(' ').map((k) =>
                k === '/' && keys.length > 1 ? (
                  <span key={k} className="text-ink3">
                    /
                  </span>
                ) : (
                  <kbd key={k} className="mx-kbd">
                    {k}
                  </kbd>
                ),
              )}
            </dt>
            <dd className="text-ink2">{what}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-[11.5px] text-ink3">
        Search understands <code>from:</code>, <code>tag:</code>, <code>is:unread</code>,{' '}
        <code>is:starred</code>, <code>is:waiting</code>, <code>in:sent</code>,{' '}
        <code>in:trash</code>.
      </p>
    </div>
  );
}
