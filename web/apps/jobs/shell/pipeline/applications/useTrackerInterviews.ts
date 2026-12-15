import { useEffect, useState } from 'react';
import { listInterviewEvents, type InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const NONE: InterviewEvent[] = [];

/**
 * Interview events (including handled ones) for the tracker's stats and
 * upcoming-interview pills. Private: callers pass false while impersonating.
 * A failed read leaves the tracker on its stage-only numbers.
 */
export function useTrackerInterviews(enabled: boolean): InterviewEvent[] {
  const [events, setEvents] = useState<InterviewEvent[]>(NONE);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    listInterviewEvents(true)
      .then((list) => {
        if (alive) setEvents(Array.isArray(list) ? list : NONE);
      })
      .catch(() => {
        if (alive) setEvents(NONE);
      });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return enabled ? events : NONE;
}
