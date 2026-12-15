import { useCallback, useEffect, useMemo, useState } from 'react';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';

const DAY_MS = 24 * 60 * 60 * 1000;

/** setTimeout's ceiling (~24.8 days); a later wake is re-armed on the next focus. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export interface SnoozeOption {
  id: string;
  label: string;
  days: number;
}

export const SNOOZE_OPTIONS: readonly SnoozeOption[] = [
  { id: '3d', label: 'Snooze 3 days', days: 3 },
  { id: '1w', label: 'Snooze 1 week', days: 7 },
  { id: '2w', label: 'Snooze 2 weeks', days: 14 },
];

/** The wake time `days` from `now`, as an ISO date-time. */
export function snoozeUntil(days: number, now = Date.now()): string {
  return new Date(now + days * DAY_MS).toISOString();
}

/** The snoozes still in force at `now`; a passed or unreadable wake time has expired. */
export function activeSnoozes(
  snoozed: Readonly<Record<string, string>>,
  now = Date.now(),
): Map<string, string> {
  const active = new Map<string, string>();
  for (const [id, until] of Object.entries(snoozed)) {
    const at = Date.parse(until);
    if (Number.isFinite(at) && at > now) active.set(id, until);
  }
  return active;
}

/** "Wed, Nov 18": when a snoozed application comes back. */
export function formatWake(until: string): string {
  const date = new Date(until);
  if (Number.isNaN(date.getTime())) return until;
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export interface ApplicationSnooze {
  /** Snoozed application ids → wake time, only those still asleep. */
  snoozed: ReadonlyMap<string, string>;
  snooze: (id: string, days: number) => string;
  wake: (id: string) => void;
  wakeAll: () => void;
}

/**
 * Tracker snoozes, kept on this device in the Jobs UI prefs. A snooze only hides
 * a card until its wake time: it never touches the application on the server.
 * Expiry is checked on every render, when the window regains focus, and by a
 * timer for the next wake, so a card comes back without a reload.
 */
export function useApplicationSnooze(): ApplicationSnooze {
  const { prefs, update } = useJobsUiPrefs();
  const [now, setNow] = useState(() => Date.now());
  const stored = prefs.snoozedApplications;
  const snoozed = useMemo(() => activeSnoozes(stored, now), [stored, now]);

  const nextWake = useMemo(() => {
    let soonest = Infinity;
    for (const until of snoozed.values()) soonest = Math.min(soonest, Date.parse(until));
    return soonest;
  }, [snoozed]);

  // Every render re-checks the clock (a background tab throttles timers); moving
  // `now` past the soonest wake drops it, so this settles after one pass.
  const clock = Date.now();
  if (nextWake <= clock) setNow(clock);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!Number.isFinite(nextWake)) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(MAX_TIMER_MS, Math.max(0, nextWake - Date.now()) + 50),
    );
    return () => window.clearTimeout(timer);
  }, [nextWake]);

  // Drop expired entries so the prefs never grow with stale ids.
  const expired = Object.keys(stored).length - snoozed.size;
  useEffect(() => {
    if (expired <= 0) return;
    update((prev) => {
      const live = activeSnoozes(prev.snoozedApplications);
      return { ...prev, snoozedApplications: Object.fromEntries(live) };
    });
  }, [expired, update]);

  const snooze = useCallback(
    (id: string, days: number) => {
      const until = snoozeUntil(days);
      update((prev) => ({
        ...prev,
        snoozedApplications: { ...prev.snoozedApplications, [id]: until },
      }));
      return until;
    },
    [update],
  );

  const wake = useCallback(
    (id: string) => {
      update((prev) => {
        if (!(id in prev.snoozedApplications)) return prev;
        const next = { ...prev.snoozedApplications };
        delete next[id];
        return { ...prev, snoozedApplications: next };
      });
    },
    [update],
  );

  const wakeAll = useCallback(() => {
    update((prev) => ({ ...prev, snoozedApplications: {} }));
  }, [update]);

  return { snoozed, snooze, wake, wakeAll };
}
