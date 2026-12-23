import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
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
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: 0, gcTime: 0 },
        },
      }),
  );
  const identity = useWorkspaceIdentity();
  const accessState = usePrivateWorkspaceAccessState();
  const available = accessState === 'available';
  const profileId = useAuthOptional()?.userId ?? null;
  const [summary, setSummary] = useState<Summary>();
  const [attempt, retry] = useState(0);
  const [hidden, setHidden] = useState(() => document.hidden);
  const deniedRef = useRef(false);
  const canLoad = Boolean(identity && profileId && available);

  const summaryQuery = useQuery(
    {
      queryKey: ['private', 'reminders', identity, profileId, attempt],
      enabled: canLoad && !hidden && !deniedRef.current,
      staleTime: 0,
      gcTime: 0,
      queryFn: async ({ signal }): Promise<Summary | null> => {
        if (deniedRef.current || document.hidden || !identity || !profileId) return null;
        const today = todayISO();
        try {
          let reminders = await readReminders(profileId, today, signal);
          signal.throwIfAborted();
          if (!reminders.initialized) {
            const { loadPrivateState } = await import('./privateTrackerSync');
            signal.throwIfAborted();
            await loadPrivateState(profileId, signal);
            signal.throwIfAborted();
            reminders = await readReminders(profileId, today, signal);
          }
          return { identity, today, status: 'ready', reminders };
        } catch (error) {
          if (signal.aborted) throw error;
          const denied = accessDenied(error);
          if (denied) deniedRef.current = true;
          return { identity, today, status: denied ? 'hidden' : 'error' };
        }
      },
    },
    queryClient,
  );
  const refetchSummary = summaryQuery.refetch;

  useEffect(() => {
    if (!summaryQuery.data) return;
    setSummary(summaryQuery.data);
  }, [summaryQuery.data, summaryQuery.dataUpdatedAt]);

  useEffect(() => {
    setSummary(undefined);
    deniedRef.current = false;
    if (!canLoad) {
      void queryClient.cancelQueries();
      queryClient.clear();
      return;
    }
    const lock = () => {
      void queryClient.cancelQueries();
      queryClient.clear();
      setSummary(undefined);
    };
    const queryKey = ['private', 'reminders', identity, profileId, attempt] as const;
    const refresh = () => {
      if (deniedRef.current || document.hidden) return;
      void refetchSummary().then((result) => {
        if (
          result.status === 'success' &&
          result.data &&
          queryClient.getQueryState(queryKey)?.data === result.data
        ) {
          setSummary(result.data);
        }
      });
    };
    const wake = () => {
      lock();
      deniedRef.current = false;
      const nowHidden = document.hidden;
      setHidden(nowHidden);
      if (!nowHidden) refresh();
    };
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) wake();
    };
    const stop = subscribePrivateChanges(refresh);
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pagehide', lock);
    window.addEventListener('pageshow', restore);
    return () => {
      stop();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pagehide', lock);
      window.removeEventListener('pageshow', restore);
      void queryClient.cancelQueries();
      queryClient.clear();
    };
  }, [attempt, canLoad, identity, profileId, queryClient, refetchSummary]);

  // If a detail read or write loses authorization, hide the badge and Home
  // summary immediately, even when the last count request had succeeded.
  const revoke = useCallback(() => {
    deniedRef.current = true;
    void queryClient.cancelQueries();
    queryClient.clear();
    setSummary((previous) =>
      previous?.identity === identity
        ? { identity: previous.identity, today: previous.today, status: 'hidden' }
        : previous,
    );
  }, [identity, queryClient]);
  const current = identity && summary?.identity === identity ? summary : undefined;
  return (
    <Context.Provider
      value={{
        identity,
        profileId,
        today: current?.today ?? '',
        reminders: current?.reminders,
        status: current?.status ?? (identity && accessState !== 'hidden' ? 'loading' : 'hidden'),
        retry: () => {
          deniedRef.current = false;
          retry((n) => n + 1);
        },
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
