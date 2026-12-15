import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  subscribeNotificationEvents,
  type LiveNotificationEvent,
} from '@jobs/platform/api/notificationApi';
import { activityIdentity } from './EmployerActivityCenter';

/**
 * The live activity feed of one company: the last 20 employer events, which
 * of them are unread, and a version that bumps (debounced) whenever fresh
 * activity should reload the open view. `onActivity` runs with each bump.
 */
export function useEmployerActivity(organizationId: string | undefined, onActivity: () => void) {
  const [liveVersion, setLiveVersion] = useState(0);
  const [events, setEvents] = useState<LiveNotificationEvent[]>([]);
  const [unreadKeys, setUnreadKeys] = useState<ReadonlySet<string>>(() => new Set());
  const refreshTimerRef = useRef<number | null>(null);
  const keysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!organizationId) return;
    const subscribedAt = Date.now();
    setEvents([]);
    setUnreadKeys(new Set());
    keysRef.current.clear();
    const unsubscribe = subscribeNotificationEvents({
      organizationId,
      onEvent: (event) => {
        const relevantEmployerEvent =
          event &&
          !event.polling &&
          (!event.scope || event.scope === 'employer') &&
          (!event.organizationId || event.organizationId === organizationId);
        const createdAt = event?.createdAt ? Date.parse(event.createdAt) : Number.NaN;
        const isFresh = !Number.isFinite(createdAt) || createdAt >= subscribedAt - 1_000;
        if (relevantEmployerEvent) {
          const identity = activityIdentity(event);
          if (!keysRef.current.has(identity)) {
            keysRef.current.add(identity);
            setEvents((current) => {
              const next = [event, ...current].slice(0, 20);
              keysRef.current = new Set(next.map(activityIdentity));
              return next;
            });
            if (isFresh) setUnreadKeys((current) => new Set(current).add(identity));
          }
        }
        if (!event?.polling && (!relevantEmployerEvent || !isFresh)) return;
        if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = window.setTimeout(() => {
          refreshTimerRef.current = null;
          setLiveVersion((version) => version + 1);
          onActivity();
        }, 250);
      },
    });
    return () => {
      unsubscribe();
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [organizationId, onActivity]);

  // Only events still in the list count as unread, so the badge matches what the panel shows.
  const visibleUnreadKeys = useMemo(
    () => new Set(events.map(activityIdentity).filter((key) => unreadKeys.has(key))),
    [events, unreadKeys],
  );

  /** Mark one event read, or every event when `key` is empty. */
  const markRead = useCallback((key?: string) => {
    setUnreadKeys((current) => {
      if (!key) return new Set();
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }, []);

  return { liveVersion, events, unreadKeys: visibleUnreadKeys, markRead };
}
