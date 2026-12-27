import { useRef, useState } from 'react';
import {
  ArchiveIcon,
  ChevronDownIcon,
  Clock3Icon,
  HourglassIcon,
  InboxIcon as InboxIcon,
  MailIcon,
  SendIcon,
  StarIcon,
  TagIcon,
  Trash2Icon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { JobsHue } from '@jobs/design/jobsHue';
import type { InboxFolderParam } from '@jobs/jobsPaths';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { MAIL_LABEL_TEXT, type MailCounts } from './mailActionsApi';
import { MailPopover } from './MailPopover';
import { ACTION_MAIL_LABELS, MAIL_LABEL_HUE, mailLabelText } from './mailUi';

export { InboxRow, type InboxRowModel } from './InboxRow';
export { LinkSuggestion, MailMessageCard, RoleStrip, type ViewMessage } from './InboxMessageView';
export { InboxShortcutsList } from './InboxShortcutsList';

export interface FolderDef {
  id: InboxFolderParam;
  label: string;
  icon: LucideIcon;
  hue?: JobsHue;
}

export const INBOX_FOLDERS: readonly FolderDef[] = [
  { id: 'inbox', label: 'Inbox', icon: InboxIcon, hue: 'sky' },
  { id: 'unread', label: 'Unread', icon: MailIcon, hue: 'indigo' },
  { id: 'starred', label: 'Starred', icon: StarIcon, hue: 'amber' },
  { id: 'snoozed', label: 'Snoozed', icon: Clock3Icon, hue: 'violet' },
  { id: 'awaiting', label: 'Waiting on reply', icon: HourglassIcon, hue: 'orange' },
  { id: 'sent', label: 'Sent', icon: SendIcon, hue: 'teal' },
  { id: 'archived', label: 'Archived', icon: ArchiveIcon },
  { id: 'trash', label: 'Trash', icon: Trash2Icon, hue: 'rose' },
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
        tabIndex={0}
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
          tabIndex={0}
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
            <TagIcon aria-hidden className="text-ink3" />
          )}
          <span className="max-w-[8rem] truncate">{label ? mailLabelText(label) : 'Tags'}</span>
          <ChevronDownIcon aria-hidden className="text-ink3" />
        </button>
      )}
    >
      <div role="group" aria-label="Tags" className="grid gap-px">
        {withMail.length === 0 ? (
          <p className="px-2 py-1 text-[12px] leading-snug text-ink3">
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
          <button
            tabIndex={0}
            type="button"
            className="mx-folder text-ink3"
            onClick={() => pick(label)}
          >
            <XIcon className="mx-folder__icon" aria-hidden />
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
  const stripRef = useRef<HTMLElement>(null);
  useScrollRow(stripRef, { selector: '[aria-current]', key: `${folder}:${label}` });
  if (variant === 'strip') {
    return (
      <div className="mx-folder-bar">
        <nav ref={stripRef} aria-label="Mail folders" className="mx-folder-strip">
          {INBOX_FOLDERS.map((def) => {
            const { n, hot } = folderCount(def.id, counts, totalUnread);
            const Icon = def.icon;
            return (
              <button
                tabIndex={0}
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
            tabIndex={0}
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
