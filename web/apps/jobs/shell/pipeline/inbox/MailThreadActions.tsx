import { useEffect, useRef, useState } from 'react';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  Clock3Icon,
  ForwardIcon,
  Link2Icon,
  Loader2Icon,
  MailOpenIcon,
  RotateCcwIcon,
  StarIcon,
  TagIcon,
  Trash2Icon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import type { EmailMessage, EmailThread } from '@jobs/lib/types/jobTypes';
import {
  MAIL_LABEL_TEXT,
  archiveMailThread,
  deleteMailThread,
  labelMailThread,
  markMailThreadUnread,
  purgeMailThread,
  restoreMailThread,
  snoozeMailThread,
  starMailThread,
} from './mailActionsApi';
import { MailPopover } from './MailPopover';
import { shortWhen } from './mailText';
import {
  ForwardForm,
  LinkForm,
  SnoozePanel,
  TagPicker,
  snoozeChoices,
} from './MailThreadActionPanels';

export { snoozeChoices } from './MailThreadActionPanels';

export type MailActionPanel = 'tag' | 'snooze' | 'forward' | 'link';

export interface MailThreadActionsProps {
  thread: EmailThread;
  messages: EmailMessage[];
  /** The thread left the current view (archived, moved back, deleted, purged, or marked unread). */
  onRemoved: () => void;
  /** A deleted, archived, or snoozed thread came back after Undo. */
  onRestored: () => void;
  onLinked: (thread: EmailThread) => void;
  /** The thread's tag changed (or was cleared back to the classifier's label). */
  onTagged?: (thread: EmailThread) => void;
  /** Star or snooze changed in place. */
  onChanged?: (patch: Partial<EmailThread>) => void;
  /** Mail can leave the apply address; false while it is unset or unhealthy. */
  canForward?: boolean;
  /** Why Forward is off, for its tooltip, when the host knows better than "set up". */
  cannotForwardReason?: string;
  /** Opens one panel from a keyboard shortcut; a new nonce re-opens it. */
  request?: { panel: MailActionPanel; nonce: number } | null;
  /** Shortcut hints in tooltips. */
  showKeys?: boolean;
}

/**
 * The reading pane's toolbar for one apply-inbox thread: archive, star,
 * snooze, tag, mark unread, link to a role, forward, and delete (or, in
 * Trash, restore and delete forever). Archive, delete, snooze and tag offer
 * Undo; only "Delete forever" is permanent, and it asks first.
 */
export function MailThreadActions({
  thread,
  messages,
  onRemoved,
  onRestored,
  onLinked,
  onTagged,
  onChanged,
  canForward = true,
  cannotForwardReason = 'Forwarding needs a working apply address',
  request,
  showKeys = true,
}: MailThreadActionsProps) {
  const { push: toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [panel, setPanel] = useState<MailActionPanel | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const purgeRef = useRef<HTMLButtonElement>(null);
  const purgeAsked = useRef(false);
  const latestInbound =
    [...messages].reverse().find((m) => m.direction === 'inbound') ?? messages.at(-1);
  const key = (k: string) => (showKeys ? ` (${k})` : '');

  useEffect(() => {
    setPanel(null);
    setError(null);
    setConfirmPurge(false);
  }, [thread.id]);

  useEffect(() => {
    if (request && !thread.deleted) setPanel(request.panel);
  }, [request, thread.deleted]);

  // The confirm replaces the button that asked; keep focus on the safe choice, then hand it back.
  useEffect(() => {
    if (confirmPurge) {
      purgeAsked.current = true;
      keepRef.current?.focus();
    } else if (purgeAsked.current) {
      purgeAsked.current = false;
      purgeRef.current?.focus();
    }
  }, [confirmPurge]);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const archive = () =>
    run('archive', async () => {
      const archived = !thread.archived;
      await archiveMailThread(thread.id, archived);
      toast(archived ? 'Archived.' : 'Moved to inbox.', 'info', {
        label: 'Undo',
        onClick: () => {
          archiveMailThread(thread.id, !archived)
            .then(onRestored)
            .catch(() => toast('Could not undo. Try again from the Archived view.', 'bad'));
        },
      });
      onRemoved();
    });

  const star = () =>
    run('star', async () => {
      const starred = !thread.starred;
      onChanged?.({ starred });
      try {
        await starMailThread(thread.id, starred);
      } catch (err) {
        onChanged?.({ starred: !starred });
        throw err;
      }
    });

  const snooze = (until: Date | null) =>
    run('snooze', async () => {
      await snoozeMailThread(thread.id, until);
      setPanel(null);
      if (!until) {
        onChanged?.({ snoozedUntil: undefined });
        toast('Back in your inbox.', 'info');
        onRestored();
        return;
      }
      toast(`Snoozed until ${shortWhen(until.toISOString())}.`, 'info', {
        label: 'Undo',
        onClick: () => {
          snoozeMailThread(thread.id, null)
            .then(onRestored)
            .catch(() => toast('Could not undo the snooze.', 'bad'));
        },
      });
      onRemoved();
    });

  const applyTag = (label: string) =>
    run('tag', async () => {
      const previous = thread.labelSource === 'user' ? (thread.label ?? '') : '';
      const out = await labelMailThread(thread.id, label);
      const tagged = (res: { label: string; labelSource: string }): EmailThread => ({
        ...thread,
        label: res.label,
        labelSource:
          res.labelSource === 'user' || res.labelSource === 'auto' ? res.labelSource : undefined,
      });
      onTagged?.(tagged(out));
      setPanel(null);
      toast(label ? `Tagged ${MAIL_LABEL_TEXT[label] ?? label}.` : 'Tag cleared.', 'info', {
        label: 'Undo',
        onClick: () => {
          labelMailThread(thread.id, previous)
            .then((res) => onTagged?.(tagged(res)))
            .catch(() => toast('Could not undo the tag.', 'bad'));
        },
      });
    });

  const markUnread = () =>
    run('unread', async () => {
      const flipped = await markMailThreadUnread(thread.id);
      if (flipped === 0) {
        toast('Nothing to mark unread: this conversation has only mail you sent.', 'info');
        return;
      }
      toast('Marked unread.', 'info');
      onRemoved();
    });

  const remove = () =>
    run('delete', async () => {
      await deleteMailThread(thread.id);
      toast('Moved to Trash.', 'info', {
        label: 'Undo',
        onClick: () => {
          restoreMailThread(thread.id)
            .then(onRestored)
            .catch(() => toast('Could not bring the thread back.', 'bad'));
        },
      });
      onRemoved();
    });

  const restore = () =>
    run('restore', async () => {
      await restoreMailThread(thread.id);
      toast('Restored.', 'good');
      onRemoved();
    });

  const purge = () =>
    run('purge', async () => {
      await purgeMailThread(thread.id);
      toast('Deleted forever.', 'info');
      onRemoved();
    });

  if (thread.deleted) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="Thread actions" className="flex flex-wrap items-center gap-1">
          <button
            tabIndex={0}
            type="button"
            className="mx-text-btn"
            disabled={busy !== null}
            onClick={() => void restore()}
          >
            <RotateCcwIcon aria-hidden />
            Restore
          </button>
          {confirmPurge ? (
            <span role="alert" className="flex flex-wrap items-center gap-1 text-[12px] text-ink2">
              Delete forever? This can’t be undone.
              <button
                tabIndex={0}
                type="button"
                className="mx-text-btn text-bad"
                disabled={busy !== null}
                onClick={() => void purge()}
              >
                {busy === 'purge' ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                Delete forever
              </button>
              <button
                tabIndex={0}
                ref={keepRef}
                type="button"
                className="mx-text-btn"
                onClick={() => setConfirmPurge(false)}
              >
                Keep
              </button>
            </span>
          ) : (
            <button
              tabIndex={0}
              ref={purgeRef}
              type="button"
              className="mx-text-btn text-bad"
              disabled={busy !== null}
              onClick={() => setConfirmPurge(true)}
            >
              <Trash2Icon aria-hidden />
              Delete forever
            </button>
          )}
        </div>
        {error ? (
          <p role="alert" className="w-full text-[12px] text-bad">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const choices = snoozeChoices();

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div role="group" aria-label="Thread actions" className="flex flex-wrap items-center gap-0.5">
        <button
          tabIndex={0}
          type="button"
          className="mx-icon-btn"
          aria-label={thread.archived ? 'Move to inbox' : 'Archive'}
          title={`${thread.archived ? 'Move to inbox' : 'Archive'}${key('E')}`}
          disabled={busy !== null}
          onClick={() => void archive()}
        >
          {thread.archived ? <ArchiveRestoreIcon aria-hidden /> : <ArchiveIcon aria-hidden />}
        </button>
        <button
          tabIndex={0}
          type="button"
          className="mx-icon-btn"
          aria-label={thread.starred ? 'Unstar' : 'Star'}
          aria-pressed={Boolean(thread.starred)}
          data-hue="amber"
          title={`${thread.starred ? 'Unstar' : 'Star'}${key('S')}`}
          disabled={busy !== null}
          onClick={() => void star()}
        >
          <StarIcon aria-hidden className={thread.starred ? 'fill-current text-[var(--jh)]' : ''} />
        </button>
        <MailPopover
          open={panel === 'snooze'}
          onClose={() => setPanel(null)}
          label="Snooze until"
          trigger={(props) => (
            <button
              type="button"
              tabIndex={0}
              {...props}
              className="mx-icon-btn"
              data-hue="violet"
              aria-label={thread.snoozedUntil ? 'Snoozed' : 'Snooze'}
              title={`Snooze${key('B')}`}
              disabled={busy !== null}
              onClick={() => setPanel((p) => (p === 'snooze' ? null : 'snooze'))}
            >
              <Clock3Icon aria-hidden />
            </button>
          )}
        >
          <SnoozePanel
            choices={choices}
            snoozedUntil={thread.snoozedUntil}
            busy={busy === 'snooze'}
            onPick={(at) => void snooze(at)}
          />
        </MailPopover>
        <MailPopover
          open={panel === 'tag'}
          onClose={() => setPanel(null)}
          label="Tag this conversation"
          className="w-[19rem]"
          trigger={(props) => (
            <button
              type="button"
              tabIndex={0}
              {...props}
              className="mx-icon-btn"
              aria-label="Tag"
              title={`Tag${key('L')}`}
              disabled={busy !== null}
              onClick={() => setPanel((p) => (p === 'tag' ? null : 'tag'))}
            >
              {busy === 'tag' ? (
                <Loader2Icon className="animate-spin" aria-hidden />
              ) : (
                <TagIcon aria-hidden />
              )}
            </button>
          )}
        >
          <TagPicker
            thread={thread}
            disabled={busy !== null}
            onPick={(label) => void applyTag(label)}
          />
        </MailPopover>
        <button
          tabIndex={0}
          type="button"
          className="mx-icon-btn"
          aria-label="Mark unread"
          title={`Mark unread${key('U')}`}
          disabled={busy !== null}
          onClick={() => void markUnread()}
        >
          <MailOpenIcon aria-hidden />
        </button>
        <span aria-hidden className="mx-sep" />
        <MailPopover
          open={panel === 'link'}
          onClose={() => setPanel(null)}
          label="Link to a role"
          className="w-[19rem]"
          trigger={(props) => (
            <button
              type="button"
              tabIndex={0}
              {...props}
              className="mx-icon-btn"
              aria-label={thread.applicationId ? 'Change role' : 'Link to role'}
              title={thread.applicationId ? 'Change role' : 'Link to role'}
              disabled={busy !== null}
              onClick={() => setPanel((p) => (p === 'link' ? null : 'link'))}
            >
              <Link2Icon aria-hidden />
            </button>
          )}
        >
          <LinkForm
            thread={thread}
            onDone={(next) => {
              setPanel(null);
              onLinked(next);
              toast(next.applicationId ? 'Linked to the role.' : 'Unlinked.', 'good');
            }}
          />
        </MailPopover>
        <MailPopover
          open={panel === 'forward'}
          onClose={() => setPanel(null)}
          label="Forward to your email"
          className="w-[19rem]"
          trigger={(props) => (
            <button
              type="button"
              tabIndex={0}
              {...props}
              className="mx-icon-btn"
              aria-label="Forward"
              title={canForward ? 'Forward to your email' : cannotForwardReason}
              disabled={busy !== null || !latestInbound || !canForward}
              onClick={() => setPanel((p) => (p === 'forward' ? null : 'forward'))}
            >
              <ForwardIcon aria-hidden />
            </button>
          )}
        >
          {latestInbound ? (
            <ForwardForm
              message={latestInbound}
              onDone={() => {
                setPanel(null);
                toast('Forwarded.', 'good');
              }}
            />
          ) : null}
        </MailPopover>
        <button
          tabIndex={0}
          type="button"
          className="mx-icon-btn mx-icon-btn--danger"
          aria-label="Delete"
          title={`Delete${key('#')}`}
          disabled={busy !== null}
          onClick={() => void remove()}
        >
          <Trash2Icon aria-hidden />
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
