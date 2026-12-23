import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LockKeyholeIcon } from 'lucide-react';
import { useAuthOptional } from '@/platform/session/authContext';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { usePrivateWorkspaceAccessState, useWorkspaceIdentity } from './WorkspaceAccess';
import { todayISO } from './TrackerBook';
import { accessDenied, readReminders, type Reminders } from './privateTrackerApi';
import { subscribePrivateChanges } from './privateTrackerEvents';

type Summary = {
  identity: string;
  today: string;
  status: 'ready' | 'hidden' | 'error';
  reminders?: Reminders;
};
type ReminderContext = {
  status: Summary['status'] | 'loading';
  identity: string | null;
  profileId: string | null;
  today: string;
  reminders: Reminders | undefined;
  retry: () => void;
  revoke: () => void;
};
const Context = createContext<ReminderContext>({
  status: 'hidden',
  identity: null,
  profileId: null,
  today: '',
  reminders: undefined,
  retry: () => {},
  revoke: () => {},
});
export const usePrivateReminders = () => useContext(Context);

// One count-only feed for Jobs Home, the bell and the open queue. Never publish
// these counts to the ordinary inbox badge, analytics or shared client caches.
export function PrivateRemindersProvider({ children }: { children: ReactNode }) {
  const identity = useWorkspaceIdentity();
  const accessState = usePrivateWorkspaceAccessState();
  const available = accessState === 'available';
  const profileId = useAuthOptional()?.userId ?? null;
  const [summary, setSummary] = useState<Summary>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    setSummary(undefined);
    if (!identity || !profileId || !available) return;
    const owner = profileId,
      session = identity;
    let request: AbortController | undefined;
    let denied = false;
    function lock() {
      request?.abort();
      setSummary(undefined);
    }
    async function refresh() {
      if (denied || document.hidden) return;
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      const today = todayISO();
      try {
        let reminders = await readReminders(owner, today, signal);
        signal.throwIfAborted();
        if (!reminders.initialized) {
          const { loadPrivateState } = await import('./privateTrackerSync');
          signal.throwIfAborted();
          await loadPrivateState(owner, signal);
          signal.throwIfAborted();
          reminders = await readReminders(owner, today, signal);
        }
        if (!signal.aborted) setSummary({ identity: session, today, status: 'ready', reminders });
      } catch (error) {
        if (signal.aborted) return;
        denied = accessDenied(error);
        setSummary({ identity: session, today, status: denied ? 'hidden' : 'error' });
      }
    }
    function wake() {
      lock();
      denied = false;
      void refresh();
    }
    function restore(e: PageTransitionEvent) {
      if (e.persisted) wake();
    }
    const stop = subscribePrivateChanges(() => void refresh());
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pagehide', lock);
    window.addEventListener('pageshow', restore);
    const timer = window.setInterval(() => void refresh(), 60_000);
    void refresh();
    return () => {
      request?.abort();
      stop();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pagehide', lock);
      window.removeEventListener('pageshow', restore);
    };
  }, [identity, profileId, available, attempt]);

  // If a detail read or write loses authorization, hide the badge and Home
  // summary immediately, even when the last count request had succeeded.
  const revoke = useCallback(() => {
    setSummary((previous) =>
      previous?.identity === identity
        ? { identity: previous.identity, today: previous.today, status: 'hidden' }
        : previous,
    );
  }, [identity]);
  const current = identity && summary?.identity === identity ? summary : undefined;
  return (
    <Context.Provider
      value={{
        identity,
        profileId,
        today: current?.today ?? '',
        reminders: current?.reminders,
        status: current?.status ?? (identity && accessState !== 'hidden' ? 'loading' : 'hidden'),
        retry: () => retry((n) => n + 1),
        revoke,
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function PrivateReminderLink() {
  const { reminders } = usePrivateReminders();
  if (!reminders?.due) return null;
  return (
    <Link
      to={JOBS_PATHS.pipeline + '?followups=1'}
      data-analytics-sensitive="true"
      data-route-replay="blocked"
      className="ph-no-capture flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-3 py-2 text-[length:var(--fs-xs)] text-ink hover:bg-[var(--jobs-muted-fill)]"
    >
      <span className="inline-flex items-center gap-1.5 font-medium">
        <LockKeyholeIcon className="size-3.5" aria-hidden /> Private follow-ups
      </span>
      <span className="tabular-nums text-ink2">
        {reminders.overdue} overdue · {reminders.due - reminders.overdue} due today
      </span>
      <span className="ml-auto font-medium text-[var(--accent-text)]">Review queue</span>
    </Link>
  );
}
