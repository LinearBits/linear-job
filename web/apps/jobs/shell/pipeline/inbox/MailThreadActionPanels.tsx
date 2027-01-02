import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { CheckIcon, ForwardIcon, Loader2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useAuthOptional } from '@/platform/session/authContext';
import { fetchApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { Application, EmailMessage, EmailThread } from '@jobs/lib/types/jobTypes';
import { MAIL_LABEL_TEXT, forwardMailMessage, linkMailThread } from './mailActionsApi';
import { MAIL_LABEL_HUE, mailLabelText } from './mailUi';
import { mailSendErrorText, shortWhen } from './mailText';

const FIELD =
  'h-8 min-w-0 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-2.5 text-[12.5px] text-ink outline-none focus:border-edge2';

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

export function SnoozePanel({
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
          tabIndex={busy ? -1 : 0}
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
        <label htmlFor={inputId} className="text-[12px] font-medium text-ink3">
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
            tabIndex={busy || !customValid ? -1 : 0}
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
          tabIndex={busy ? -1 : 0}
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

export function TagPicker({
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
      <p className="text-[12px] font-semibold text-ink2">
        {userTagged ? 'Tagged by you' : current ? 'Tagged automatically' : 'Tag this conversation'}
      </p>
      <div role="group" aria-label="Mail category" className="flex flex-wrap gap-1">
        {Object.keys(MAIL_LABEL_TEXT).map((label) => {
          const selected = label === current;
          return (
            <button
              tabIndex={disabled || (selected && userTagged) ? -1 : 0}
              key={label}
              type="button"
              aria-pressed={selected}
              disabled={disabled || (selected && userTagged)}
              onClick={() => onPick(label)}
              className="mx-chip"
              data-hue={MAIL_LABEL_HUE[label]}
            >
              {selected ? (
                <CheckIcon className="h-3 w-3" aria-hidden />
              ) : (
                <span aria-hidden className="mx-chip__dot" />
              )}
              {mailLabelText(label)}
            </button>
          );
        })}
      </div>
      <p className="text-[12px] leading-snug text-ink3">
        Your tag files the whole conversation and wins over the automatic one.
        {userTagged ? (
          <>
            {' '}
            <button
              tabIndex={disabled ? -1 : 0}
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

export function ForwardForm({ message, onDone }: { message: EmailMessage; onDone: () => void }) {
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
      <p className="text-[12px] font-semibold text-ink2">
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
      <p className="text-[12px] text-ink3">Mail forwards only to your own account email.</p>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      <button
        tabIndex={sending ? -1 : 0}
        type="submit"
        className="jobs-btn-soft justify-self-end"
        disabled={sending}
      >
        {sending ? (
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : (
          <ForwardIcon className="h-3.5 w-3.5" aria-hidden />
        )}
        Send
      </button>
    </form>
  );
}

export function LinkForm({
  thread,
  onDone,
}: {
  thread: EmailThread;
  onDone: (thread: EmailThread) => void;
}) {
  const runtime = useAppRuntime();
  const [value, setValue] = useState(thread.applicationId ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectId = useId();

  const appsQuery = useQuery(
    {
      queryKey: ['jobs', 'applications-page', 100],
      queryFn: async () => (await fetchApplicationsPage(100))?.applications ?? [],
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const apps: Application[] | null =
    appsQuery.isPending || appsQuery.isError ? null : (appsQuery.data ?? []);
  const currentAppMissing =
    Boolean(thread.applicationId) &&
    apps !== null &&
    !apps.some((app) => app.id === thread.applicationId);

  return (
    <form
      className="grid gap-1.5 p-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (saving || apps === null) return;
        setSaving(true);
        setError(null);
        linkMailThread(thread.id, value)
          .then(onDone)
          .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not link'))
          .finally(() => setSaving(false));
      }}
    >
      <label htmlFor={selectId} className="text-[12px] font-semibold text-ink2">
        Which application is this mail about?
      </label>
      {appsQuery.isError ? (
        <div role="alert" className="flex items-center justify-between gap-2 text-[12px] text-bad">
          <span>Could not load your applications.</span>
          <button
            tabIndex={0}
            type="button"
            className="shrink-0 font-semibold text-accent hover:underline"
            onClick={() => void appsQuery.refetch()}
          >
            Retry
          </button>
        </div>
      ) : apps === null ? (
        <p className="flex items-center gap-1.5 text-[12px] text-ink3">
          <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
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
          {currentAppMissing && thread.applicationId ? (
            <option value={thread.applicationId}>
              {[thread.jobTitle, thread.jobCompany].filter(Boolean).join(' · ') || 'Current role'}
            </option>
          ) : null}
          {apps.map((app) => (
            <option key={app.id} value={app.id}>
              {app.jobTitle || 'Untitled role'}
              {app.jobCompany ? ` · ${app.jobCompany}` : ''}
            </option>
          ))}
        </select>
      )}
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      <button
        tabIndex={0}
        type="submit"
        className="jobs-btn-soft justify-self-end"
        disabled={saving || apps === null || value === (thread.applicationId ?? '')}
      >
        {saving ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
        Save
      </button>
    </form>
  );
}
