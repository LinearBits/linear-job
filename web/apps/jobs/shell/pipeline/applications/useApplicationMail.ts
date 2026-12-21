import { useEffect, useMemo, useRef, useState } from 'react';
import {
  listApplicationMail,
  type ApplicationMailSummary,
} from '@jobs/shell/pipeline/inbox/mailActionsApi';

/** Batches of 100 stay below the endpoint cap and keep each URL short. */
const BATCH = 100;
const MAX_CONCURRENT_READS = 3;
/** Coming back to the tab sooner than this keeps the badges it left with. */
const MIN_AGE_MS = 60_000;

export type ApplicationMailIndex = ReadonlyMap<string, ApplicationMailSummary>;

const NONE: ApplicationMailIndex = new Map();

/**
 * Mail activity per tracked application, for the board and table badges.
 * Load more requests just the newly added IDs; an explicit refresh, or focus once the badges
 * have aged, reloads all of them.
 * Private: callers pass false signed out or while an admin views the member.
 */
export function useApplicationMail(
  applicationIds: readonly string[],
  enabled: boolean,
  revision = 0,
): ApplicationMailIndex {
  const key = useMemo(() => [...new Set(applicationIds)].sort().join(','), [applicationIds]);
  const [focusVersion, setFocusVersion] = useState(0);
  const readAt = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (Date.now() - readAt.current >= MIN_AGE_MS) setFocusVersion((value) => value + 1);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [enabled]);
  const [mail, setMail] = useState<ApplicationMailIndex>(NONE);
  const updateIds = useRef<(key: string) => void>(() => {});
  const active = enabled && Boolean(key);

  // Keep pending batches through Load more. Rebuilding the controller for
  // every arriving page cancels and reissues all slower reads.
  useEffect(() => {
    if (!active) {
      setMail(NONE);
      return;
    }
    readAt.current = Date.now();
    const ctrl = new AbortController();
    const fetched = new Set<string>();
    const pending = new Set<string>();
    let included = new Set<string>();
    let queue: string[] = [];
    let inFlight = 0;
    const pump = () => {
      while (!ctrl.signal.aborted && inFlight < MAX_CONCURRENT_READS && queue.length) {
        const batch = queue.splice(0, BATCH);
        for (const id of batch) pending.add(id);
        inFlight++;
        void listApplicationMail(batch, ctrl.signal)
          .then((rows) => {
            if (ctrl.signal.aborted) return;
            for (const id of batch) {
              if (included.has(id)) fetched.add(id);
            }
            const visible = rows.filter(
              (row) => included.has(row.applicationId) && row.threads > 0,
            );
            setMail((before) => {
              if (!visible.length && !batch.some((id) => before.has(id))) return before;
              const next = new Map(before);
              for (const id of batch) next.delete(id);
              for (const row of visible) next.set(row.applicationId, row);
              return next;
            });
          })
          .catch(() => {
            // Keep previous badges, and let the next focus retry at once.
            if (!ctrl.signal.aborted) readAt.current = 0;
          })
          .finally(() => {
            inFlight--;
            for (const id of batch) pending.delete(id);
            pump();
          });
      }
    };
    updateIds.current = (nextKey) => {
      included = new Set(nextKey.split(','));
      for (const id of fetched) {
        if (!included.has(id)) fetched.delete(id);
      }
      const current = included;
      setMail((before) => {
        if ([...before.keys()].every((id) => current.has(id))) return before;
        return new Map([...before].filter(([id]) => current.has(id)));
      });
      queue = [...included].filter((id) => !fetched.has(id) && !pending.has(id));
      pump();
    };
    return () => ctrl.abort();
  }, [active, revision, focusVersion]);

  useEffect(() => {
    if (active) updateIds.current(key);
  }, [active, key, revision, focusVersion]);

  // Until the new set's read lands, keep the last badges (a Load more must not blank them).
  return enabled && key ? mail : NONE;
}
