import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuthOptional } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useInterviewChanges } from '../applications/useTrackerInterviews';
import {
  listInterviewEvents,
  updateInterviewEvent,
  type InterviewEvent,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';

/**
 * The Interviews page's one copy of the viewer's interview events. The request
 * list, the calendar and the prep sidebar each used to fetch their own copy, so
 * a request marked handled or dismissed kept its dot on the calendar until a
 * reload. Everything here reads (and updates) the same list.
 */

export type InterviewEventAction = 'complete' | 'dismiss' | 'reopen';

export interface InterviewEventsApi {
  /** null until the first load finishes. */
  events: InterviewEvent[] | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  /** Applies an action and swaps the server's copy of the event into the list. */
  act: (event: InterviewEvent, action: InterviewEventAction) => Promise<InterviewEvent>;
  schedule: (event: InterviewEvent, startsAt: string, timezone: string) => Promise<void>;
}

const InterviewEventsContext = createContext<InterviewEventsApi | null>(null);

function useInterviewEventsSource(enabled: boolean): InterviewEventsApi {
  const auth = useAuthOptional();
  const accountKey = `${auth?.identityEpoch ?? 0}:${auth?.userId ?? 'guest'}`;
  const signedIn = useSignedIn();
  const [events, setEvents] = useState<InterviewEvent[] | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  // Changes made while a reload is in flight: its response predates them, so
  // they are laid back over it instead of a dismissed request reappearing.
  const mutationSeq = useRef(0);
  const mutations = useRef(new Map<string, { seq: number; event: InterviewEvent }>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    const mine = ++generation.current;
    const startedAt = mutationSeq.current;
    setLoading(true);
    try {
      // Closed ones too: past interviews stay on the calendar and in "Past".
      const fetched = await listInterviewEvents(true);
      if (!mounted.current || mine !== generation.current) return;
      const later = mutations.current;
      const next = fetched.map((event) => {
        const change = later.get(event.id);
        return change && change.seq > startedAt ? { ...event, ...change.event } : event;
      });
      for (const [id, change] of later) if (change.seq <= startedAt) later.delete(id);
      setEvents(next);
      setError(null);
    } catch (err) {
      if (!mounted.current || mine !== generation.current) return;
      setError(err instanceof Error ? err.message : 'Could not load your interviews.');
      setEvents((current) => current ?? []);
    } finally {
      if (mounted.current && mine === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    mutations.current.clear();
    if (!signedIn) {
      generation.current += 1;
      setEvents([]);
      setLoading(false);
      setError(null);
      return;
    }
    setEvents(null);
    void reload();
  }, [enabled, signedIn, accountKey, reload]);
  useInterviewChanges(enabled && signedIn, reload);

  const apply = useCallback((event: InterviewEvent, updated: InterviewEvent) => {
    const merged: InterviewEvent = { ...event, ...updated };
    mutations.current.set(event.id, { seq: ++mutationSeq.current, event: merged });
    if (mounted.current) {
      setEvents((current) =>
        current ? current.map((item) => (item.id === event.id ? merged : item)) : current,
      );
    }
    return merged;
  }, []);

  const act = useCallback(
    async (event: InterviewEvent, action: InterviewEventAction) =>
      apply(event, await updateInterviewEvent(event.id, action)),
    [apply],
  );

  const schedule = useCallback(
    async (event: InterviewEvent, startsAt: string, timezone: string) => {
      const updated = await updateInterviewEvent(event.id, 'schedule', {
        startsAt,
        timezone,
        expectedUpdatedAt: event.updatedAt,
      });
      apply(event, updated);
    },
    [apply],
  );

  return useMemo(
    () => ({ events, loading, error, reload, act, schedule }),
    [events, loading, error, reload, act, schedule],
  );
}

export function InterviewEventsProvider({ children }: { children: ReactNode }) {
  const api = useInterviewEventsSource(true);
  return <InterviewEventsContext.Provider value={api}>{children}</InterviewEventsContext.Provider>;
}

/** The page's shared list; a component rendered on its own fetches its own copy. */
export function useInterviewEvents(): InterviewEventsApi {
  const shared = useContext(InterviewEventsContext);
  const own = useInterviewEventsSource(shared === null);
  return shared ?? own;
}
