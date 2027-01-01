import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AlertTriangleIcon, Loader2Icon, SendIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  attachMailOutboxRuntime,
  hasPendingMail,
  outboxSnapshot,
  restoredDraftsSnapshot,
  restoreFailedMailSend,
  sendMailNow,
  settleRestoredDraft,
  subscribeOutbox,
  subscribeRestoredDrafts,
  undoMailSend,
  type OutboxItem,
} from './mailOutbox';
import './inbox.css';

const EmailComposeDialog = lazy(() =>
  import('./EmailComposeDialog').then((m) => ({ default: m.EmailComposeDialog })),
);

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function OutboxRow({ item, now }: { item: OutboxItem; now: number }) {
  const runtime = useAppRuntime();
  const left = Math.max(0, Math.ceil((item.dueAt - now) / 1000));
  const progress =
    item.status === 'pending' && item.delayMs > 0
      ? Math.min(1, Math.max(0, (item.dueAt - now) / item.delayMs))
      : 0;
  const failed = item.status === 'failed';
  // The countdown ticks four times a second; screen readers hear each state once, not every tick.
  const spoken = failed
    ? `${item.label}: ${item.error || 'Could not send'}`
    : item.status === 'sending'
      ? `${item.label}: sending`
      : `${item.label}: sending in ${Math.round(item.delayMs / 1000)} seconds. Undo is available.`;
  return (
    <div className="mx-outbox__item" data-failed={failed ? '' : undefined}>
      <span className="sr-only" role={failed ? 'alert' : 'status'}>
        {spoken}
      </span>
      {item.status === 'failed' ? (
        <AlertTriangleIcon className="h-4 w-4 shrink-0 text-bad" aria-hidden />
      ) : item.status === 'sending' ? (
        <Loader2Icon className="h-4 w-4 shrink-0 animate-spin text-ink3" aria-hidden />
      ) : (
        <SendIcon className="h-4 w-4 shrink-0 text-accent" aria-hidden />
      )}
      <span aria-hidden className="min-w-0 flex-1">
        <span className="block truncate font-semibold" title={item.label}>
          {item.label}
        </span>
        {/* A refusal is the sentence that says what to do next: it wraps, never cut short. */}
        <span
          className={
            failed
              ? 'block text-[12px] leading-snug text-ink2'
              : 'block truncate text-[12px] text-ink3'
          }
        >
          {item.status === 'failed'
            ? item.error || 'Could not send'
            : item.status === 'sending'
              ? 'Sending…'
              : `Sending in ${left}s`}
        </span>
      </span>
      {item.status === 'pending' ? (
        <>
          <button
            tabIndex={0}
            type="button"
            className="mx-text-btn"
            aria-label={`Undo send: ${item.label}`}
            onClick={() => undoMailSend(item.id, runtime)}
          >
            Undo
          </button>
          <button
            tabIndex={0}
            type="button"
            className="mx-text-btn"
            aria-label={`Send now: ${item.label}`}
            onClick={() => sendMailNow(item.id, runtime)}
          >
            Send now
          </button>
        </>
      ) : item.status === 'failed' ? (
        <>
          <button
            tabIndex={0}
            type="button"
            className="mx-text-btn"
            aria-label={`Retry send: ${item.label}`}
            onClick={() => sendMailNow(item.id, runtime)}
          >
            Retry
          </button>
          <button
            tabIndex={0}
            type="button"
            className="mx-text-btn"
            aria-label={`Edit: ${item.label}`}
            title="Back to the draft, to fix it or throw it away"
            onClick={() => restoreFailedMailSend(item.id, runtime)}
          >
            Edit
          </button>
        </>
      ) : null}
      {item.status === 'pending' ? (
        <span
          aria-hidden
          className="mx-outbox__bar"
          style={{ width: '100%', transform: `scaleX(${progress})` }}
        />
      ) : null}
    </div>
  );
}

/**
 * The undo-send bar: every mail waiting in the outbox, with Undo / Send now,
 * and Retry or Edit for a failed send. Mounted once in the Jobs layout, inside
 * `.jobs-app`. A new message given back by Undo or Edit reopens here, whatever
 * page the reader is on now: the dialog that sent it may be gone.
 */
export function MailOutboxBar() {
  const runtime = useAppRuntime();
  useEffect(() => attachMailOutboxRuntime(runtime), [runtime]);
  const subOutbox = useCallback(
    (listener: () => void) => subscribeOutbox(listener, runtime),
    [runtime],
  );
  const getOutbox = useCallback(() => outboxSnapshot(runtime), [runtime]);
  const subDrafts = useCallback(
    (listener: () => void) => subscribeRestoredDrafts(listener, runtime),
    [runtime],
  );
  const getDrafts = useCallback(() => restoredDraftsSnapshot(runtime), [runtime]);
  const items = useSyncExternalStore(subOutbox, getOutbox, getOutbox);
  const drafts = useSyncExternalStore(subDrafts, getDrafts, getDrafts);
  const now = useNow(items.some((item) => item.status === 'pending'));
  const waiting = items.length + drafts.length;
  const draft = drafts[0];

  // Leaving the site with mail still waiting would drop it silently.
  useEffect(() => {
    if (waiting === 0) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasPendingMail(runtime)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [runtime, waiting]);

  return (
    <>
      {items.length > 0 ? (
        <div className="mx-outbox" role="region" aria-label="Outgoing mail">
          {items.map((item) => (
            <OutboxRow key={item.id} item={item} now={now} />
          ))}
        </div>
      ) : null}
      {draft ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading composer…
            </div>
          }
        >
          <EmailComposeDialog
            key={draft.id}
            isOpen
            // Sent again (a new outbox row) or deliberately thrown away.
            onClose={() => settleRestoredDraft(draft.id, runtime)}
            initial={{
              to: draft.to,
              subject: draft.subject,
              body: draft.body,
              ...(draft.applicationId ? { applicationId: draft.applicationId } : {}),
              ...(draft.jobId ? { jobId: draft.jobId } : {}),
              restored: true,
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
