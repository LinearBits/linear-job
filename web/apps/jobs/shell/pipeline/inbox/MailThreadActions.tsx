import { useEffect, useId, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  Clock3,
  Forward,
  Link2,
  Loader2,
  MailOpen,
  RotateCcw,
  Star,
  Tag,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { useAuthOptional } from '@/platform/session/authContext';
import { fetchApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { Application, EmailMessage, EmailThread } from '@jobs/lib/types/jobTypes';
import {
  MAIL_LABEL_TEXT,
  archiveMailThread,
  deleteMailThread,
  forwardMailMessage,
  labelMailThread,
  linkMailThread,
  markMailThreadUnread,
  purgeMailThread,
  restoreMailThread,
  snoozeMailThread,
  starMailThread,
} from './mailActionsApi';
import { MailPopover } from './MailPopover';
import { MAIL_LABEL_HUE, mailLabelText } from './mailUi';
import { mailSendErrorText, shortWhen } from './mailText';

const FIELD =
  'h-8 min-w-0 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-2.5 text-[12.5px] text-ink outline-none focus:border-edge2';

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

/** Snooze choices relative to now: later today, tomorrow morning, the weekend, next week. */
export function snoozeChoices(now = new Date()): { id: string; label: string; at: Date }[] {
  const at = (days: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const out: { id: string; label: string; at: Date }[] = [];
  if (now.getHours() < 17) {
    const later = new Date(now.getTime() + 3 * 3_600_000);
    later.setMinutes(0, 0, 0);
    out.push({ id: 'later', label: 'Later today', at: later });
  }
  out.push({ id: 'tomorrow', label: 'Tomorrow', at: at(1, 8) });
  const day = now.getDay();
  if (day >= 1 && day <= 4) out.push({ id: 'weekend', label: 'This weekend', at: at(6 - day, 9) });
  // Monday morning; on a Sunday that is tomorrow, so take the Monday after.
  const toMonday = (8 - day) % 7 || 7;
  out.push({ id: 'next-week', label: 'Next week', at: at(toMonday === 1 ? 8 : toMonday, 8) });
  out.push({ id: 'two-weeks', label: 'In two weeks', at: at(14, 8) });
  return out;
}

function localInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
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
        <div role="group" aria-label="Thread actions" className="flex items-center gap-1">
          <button
            type="button"
            className="mx-text-btn"
            disabled={busy !== null}
            onClick={() => void restore()}
          >
            <RotateCcw aria-hidden />
            Restore
          </button>
          {confirmPurge ? (
            <span role="alert" className="flex items-center gap-1 text-[12px] text-ink2">
              Delete forever? This can’t be undone.
              <button
                type="button"
                className="mx-text-btn text-bad"
                disabled={busy !== null}
                onClick={() => void purge()}
              >
                {busy === 'purge' ? <Loader2 className="animate-spin" aria-hidden /> : null}
                Delete forever
              </button>
              <button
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
              ref={purgeRef}
              type="button"
              className="mx-text-btn text-bad"
              disabled={busy !== null}
              onClick={() => setConfirmPurge(true)}
            >
              <Trash2 aria-hidden />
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
          type="button"
          className="mx-icon-btn"
          aria-label={thread.archived ? 'Move to inbox' : 'Archive'}
          title={`${thread.archived ? 'Move to inbox' : 'Archive'}${key('E')}`}
          disabled={busy !== null}
          onClick={() => void archive()}
        >
          {thread.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
        </button>
        <button
          type="button"
          className="mx-icon-btn"
          aria-label={thread.starred ? 'Unstar' : 'Star'}
          aria-pressed={Boolean(thread.starred)}
          data-hue="amber"
          title={`${thread.starred ? 'Unstar' : 'Star'}${key('S')}`}
          disabled={busy !== null}
          onClick={() => void star()}
        >
          <Star aria-hidden className={thread.starred ? 'fill-current text-[var(--jh)]' : ''} />
        </button>
        <MailPopover
          open={panel === 'snooze'}
          onClose={() => setPanel(null)}
          label="Snooze until"
          trigger={(props) => (
            <button
              type="button"
              {...props}
              className="mx-icon-btn"
              data-hue="violet"
              aria-label={thread.snoozedUntil ? 'Snoozed' : 'Snooze'}
              title={`Snooze${key('B')}`}
              disabled={busy !== null}
              onClick={() => setPanel((p) => (p === 'snooze' ? null : 'snooze'))}
            >
              <Clock3 aria-hidden />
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
              {...props}
              className="mx-icon-btn"
              aria-label="Tag"
              title={`Tag${key('L')}`}
              disabled={busy !== null}
              onClick={() => setPanel((p) => (p === 'tag' ? null : 'tag'))}
            >
              {busy === 'tag' ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Tag aria-hidden />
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
          type="button"
          className="mx-icon-btn"
          aria-label="Mark unread"
          title={`Mark unread${key('U')}`}
          disabled={busy !== null}
          onClick={() => void markUnread()}
        >
          <MailOpen aria-hidden />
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
              {...props}
              className="mx-icon-btn"
              aria-label={thread.applicationId ? 'Change role' : 'Link to role'}
              title={thread.applicationId ? 'Change role' : 'Link to role'}
              disabled={busy !== null}
              onClick={() => setPanel((p) => (p === 'link' ? null : 'link'))}
            >
              <Link2 aria-hidden />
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
              {...props}
              className="mx-icon-btn"
              aria-label="Forward"
              title={canForward ? 'Forward to your email' : cannotForwardReason}
              disabled={busy !== null || !latestInbound || !canForward}
              onClick={() => setPanel((p) => (p === 'forward' ? null : 'forward'))}
            >
              <Forward aria-hidden />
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
          type="button"
          className="mx-icon-btn mx-icon-btn--danger"
          aria-label="Delete"
          title={`Delete${key('#')}`}
          disabled={busy !== null}
          onClick={() => void remove()}
        >
          <Trash2 aria-hidden />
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

function SnoozePanel({
  choices,
  snoozedUntil,
  busy,
  onPick,
}: {
  choices: { id: string; label: string; at: Date }[];
  snoozedUntil?: string | undefined;
  busy: boolean;
  onPick: (at: Date | null) => void;
}) {
  const inputId = useId();
  const [custom, setCustom] = useState(() => localInputValue(new Date(Date.now() + 86_400_000)));
  const customAt = new Date(custom);
  const customValid = !Number.isNaN(customAt.getTime()) && customAt.getTime() > Date.now() + 60_000;
  return (
    <div className="grid gap-0.5">
      <p className="mx-pop__label">Snooze until</p>
      {choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          className="mx-pop__item"
          disabled={busy}
          onClick={() => onPick(choice.at)}
        >
          {choice.label}
          <span className="mx-pop__hint">{shortWhen(choice.at.toISOString())}</span>
        </button>
      ))}
      <div className="mt-1 grid gap-1 border-t border-[var(--jobs-hairline)] px-1 pt-2">
        <label htmlFor={inputId} className="text-[11.5px] font-medium text-ink3">
          Pick a date and time
        </label>
        <div className="flex gap-1">
          <input
            id={inputId}
            type="datetime-local"
            className={cn(FIELD, 'flex-1')}
            value={custom}
            min={localInputValue(new Date())}
            onChange={(e) => setCustom(e.target.value)}
          />
          <button
            type="button"
            className="jobs-btn-soft shrink-0"
            disabled={busy || !customValid}
            onClick={() => onPick(customAt)}
          >
            Snooze
          </button>
        </div>
      </div>
      {snoozedUntil ? (
        <button
          type="button"
          className="mx-pop__item mt-1 border-t border-[var(--jobs-hairline)]"
          disabled={busy}
          onClick={() => onPick(null)}
        >
          Unsnooze now
          <span className="mx-pop__hint">was {shortWhen(snoozedUntil)}</span>
        </button>
      ) : null}
    </div>
  );
}

function TagPicker({
  thread,
  disabled,
  onPick,
}: {
  thread: EmailThread;
  disabled: boolean;
  onPick: (label: string) => void;
}) {
  const current = thread.label ?? '';
  const userTagged = thread.labelSource === 'user';
  return (
    <div className="grid gap-2 p-1">
      <p className="text-[11.5px] font-semibold text-ink2">
        {userTagged ? 'Tagged by you' : current ? 'Tagged automatically' : 'Tag this conversation'}
      </p>
      <div role="group" aria-label="Mail category" className="flex flex-wrap gap-1">
        {Object.keys(MAIL_LABEL_TEXT).map((label) => {
          const selected = label === current;
          return (
            <button
              key={label}
              type="button"
              aria-pressed={selected}
              disabled={disabled || (selected && userTagged)}
              onClick={() => onPick(label)}
              className="mx-chip"
              data-hue={MAIL_LABEL_HUE[label]}
            >
              {selected ? (
                <Check className="h-3 w-3" aria-hidden />
              ) : (
                <span aria-hidden className="mx-chip__dot" />
              )}
              {mailLabelText(label)}
            </button>
          );
        })}
      </div>
      <p className="text-[11px] leading-snug text-ink3">
        Your tag files the whole conversation and wins over the automatic one.
        {userTagged ? (
          <>
            {' '}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick('')}
              className="font-semibold text-ink2 hover:text-ink hover:underline disabled:opacity-50"
            >
              Use the automatic category
            </button>
          </>
        ) : null}
      </p>
    </div>
  );
}

function ForwardForm({ message, onDone }: { message: EmailMessage; onDone: () => void }) {
  const noteId = useId();
  const accountEmail = useAuthOptional()?.profile?.email ?? '';
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-1.5 p-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (sending) return;
        setSending(true);
        setError(null);
        forwardMailMessage(message.id, '', note)
          .then(onDone)
          // "mail not configured" and the generic 5xx line said nothing about the forward.
          .catch((err: unknown) => setError(mailSendErrorText(err)))
          .finally(() => setSending(false));
      }}
    >
      <p className="text-[11.5px] font-semibold text-ink2">
        Forward the latest message to{' '}
        {accountEmail ? <span className="font-mono">{accountEmail}</span> : 'your account email'}
      </p>
      <label htmlFor={noteId} className="sr-only">
        Note
      </label>
      <textarea
        id={noteId}
        className={cn(FIELD, 'h-16 py-1.5')}
        value={note}
        placeholder="Add a note (optional)"
        onChange={(e) => setNote(e.target.value)}
      />
      <p className="text-[11px] text-ink3">Mail forwards only to your own account email.</p>
      {error ? (
        <p role="alert" className="text-[11.5px] text-bad">
          {error}
        </p>
      ) : null}
      <button type="submit" className="jobs-btn-soft justify-self-end" disabled={sending}>
        {sending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : (
          <Forward className="h-3.5 w-3.5" aria-hidden />
        )}
        Send
      </button>
    </form>
  );
}

function LinkForm({
  thread,
  onDone,
}: {
  thread: EmailThread;
  onDone: (thread: EmailThread) => void;
}) {
  const [apps, setApps] = useState<Application[] | null>(null);
  const [value, setValue] = useState(thread.applicationId ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectId = useId();

  useEffect(() => {
    let alive = true;
    fetchApplicationsPage(100)
      .then((page) => {
        if (alive) setApps(page?.applications ?? []);
      })
      .catch(() => {
        if (alive) setApps([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <form
      className="grid gap-1.5 p-1"
      onSubmit={(e) => {
        e.preventDefault();
        setSaving(true);
        setError(null);
        linkMailThread(thread.id, value)
          .then(onDone)
          .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not link'))
          .finally(() => setSaving(false));
      }}
    >
      <label htmlFor={selectId} className="text-[11.5px] font-semibold text-ink2">
        Which application is this mail about?
      </label>
      {apps === null ? (
        <p className="flex items-center gap-1.5 text-[11.5px] text-ink3">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          Loading your roles…
        </p>
      ) : (
        <select
          id={selectId}
          className={FIELD}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        >
          <option value="">Not linked</option>
          {apps.map((app) => (
            <option key={app.id} value={app.id}>
              {app.jobTitle || 'Untitled role'}
              {app.jobCompany ? ` · ${app.jobCompany}` : ''}
            </option>
          ))}
        </select>
      )}
      {error ? (
        <p role="alert" className="text-[11.5px] text-bad">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        className="jobs-btn-soft justify-self-end"
        disabled={saving || apps === null || value === (thread.applicationId ?? '')}
      >
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
        Save
      </button>
    </form>
  );
}
