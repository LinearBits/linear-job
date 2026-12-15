import { useEffect, useMemo, useRef, useState } from 'react';
import {
  listApplicationMail,
  type ApplicationMailSummary,
} from '@jobs/shell/pipeline/inbox/mailActionsApi';

/** Batches of 100 stay below the endpoint cap and keep each URL short. */
const BATCH = 100;

export type ApplicationMailIndex = ReadonlyMap<string, ApplicationMailSummary>;

const NONE: ApplicationMailIndex = new Map();

/**
 * Mail activity per tracked application, for the board and table badges.
 * Load more requests just the newly added IDs; focus and explicit refresh reload all of them.
 * Private: callers pass false signed out or while an admin views the member.
 */
export function useApplicationMail(
  applicationIds: readonly string[],
  enabled: boolean,
  revision = 0,
): ApplicationMailIndex {
  const key = useMemo(() => [...new Set(applicationIds)].sort().join(','), [applicationIds]);
  const [focusVersion, setFocusVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setFocusVersion((value) => value + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [enabled]);
  const [mail, setMail] = useState<ApplicationMailIndex>(NONE);
  const fetched = useRef(new Set<string>());
  const refreshed = useRef({ revision, focusVersion });

  useEffect(() => {
    if (!enabled || !key) {
      fetched.current.clear();
      setMail(NONE);
      return;
    }
    const lastRefresh = refreshed.current;
    if (lastRefresh.revision !== revision || lastRefresh.focusVersion !== focusVersion) {
      fetched.current.clear();
      refreshed.current = { revision, focusVersion };
    }
    const included = new Set(key.split(','));
    for (const id of fetched.current) {
      if (!included.has(id)) fetched.current.delete(id);
    }
    setMail((before) => {
      if ([...before.keys()].every((id) => included.has(id))) return before;
      return new Map([...before].filter(([id]) => included.has(id)));
    });

    const ids = [...included].filter((id) => !fetched.current.has(id));
    const ctrl = new AbortController();
    for (let i = 0; i < ids.length; i += BATCH) {
      const batch = ids.slice(i, i + BATCH);
      void listApplicationMail(batch, ctrl.signal).then(
        (rows) => {
          if (ctrl.signal.aborted) return;
          for (const id of batch) fetched.current.add(id);
          setMail((before) => {
            const next = new Map(before);
            for (const id of batch) next.delete(id);
            for (const row of rows) {
              if (included.has(row.applicationId) && row.threads > 0)
                next.set(row.applicationId, row);
            }
            return next;
          });
        },
        () => {},
      );
    }
    return () => ctrl.abort();
  }, [enabled, key, revision, focusVersion]);

  // Until the new set's read lands, keep the last badges (a Load more must not blank them).
  return enabled && key ? mail : NONE;
}
