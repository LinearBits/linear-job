import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import {
  listApplicationMail,
  type ApplicationMailSummary,
} from '@jobs/shell/pipeline/inbox/mailActionsApi';

/** Batches of 100 stay below the endpoint cap and keep each URL short. */
const BATCH = 100;
const MAX_CONCURRENT_READS = 3;
/** Coming back to the tab sooner than this keeps the badges it left with. */
const MIN_AGE_MS = 60_000;
const QUERY_PREFIX = 'jobs-application-mail';

export type ApplicationMailIndex = ReadonlyMap<string, ApplicationMailSummary>;

interface BatchSemaphore {
  active: number;
  queue: Array<() => void>;
}

const MAIL_SEMAPHORE_TOKEN = createRuntimeToken<BatchSemaphore>('jobs/application-mail-semaphore');

function runLimited<T>(runtime: AppRuntime, fn: () => Promise<T>): Promise<T> {
  const sem = runtime.get(MAIL_SEMAPHORE_TOKEN, () => ({ active: 0, queue: [] }));
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      sem.active += 1;
      void fn().then(
        (value) => {
          sem.active -= 1;
          sem.queue.shift()?.();
          resolve(value);
        },
        (error) => {
          sem.active -= 1;
          sem.queue.shift()?.();
          reject(error);
        },
      );
    };
    if (sem.active < MAX_CONCURRENT_READS) start();
    else sem.queue.push(start);
  });
}

function chunkIds(ids: readonly string[], size: number): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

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
  const runtime = useAppRuntime();
  const emptyMap = useMemo<ApplicationMailIndex>(() => new Map(), []);
  const key = useMemo(() => [...new Set(applicationIds)].sort().join(','), [applicationIds]);
  const [focusVersion, setFocusVersion] = useState(0);
  const readAt = useRef(0);
  const prevCycleRef = useRef({ revision, focusVersion });
  const batchStateRef = useRef<{
    cycleKey: string;
    known: Set<string>;
    batches: string[][];
  }>({ cycleKey: '', known: new Set(), batches: [] });

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (Date.now() - readAt.current >= MIN_AGE_MS) setFocusVersion((value) => value + 1);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [enabled]);

  const active = enabled && Boolean(key);

  useEffect(() => {
    if (!active) {
      void runtime.queryClient.cancelQueries({ queryKey: [QUERY_PREFIX] });
      runtime.queryClient.removeQueries({ queryKey: [QUERY_PREFIX] });
    }
  }, [active, runtime]);

  const cycleKey = `${revision}:${focusVersion}`;
  const batches = useMemo(() => {
    if (!active) {
      batchStateRef.current = { cycleKey, known: new Set(), batches: [] };
      return [] as string[][];
    }
    const ids = key.split(',').filter(Boolean);
    const idSet = new Set(ids);
    const prev = batchStateRef.current;
    if (
      prev.cycleKey !== cycleKey ||
      prevCycleRef.current.revision !== revision ||
      prevCycleRef.current.focusVersion !== focusVersion
    ) {
      prevCycleRef.current = { revision, focusVersion };
      readAt.current = Date.now();
      const freshBatches = chunkIds(ids, BATCH);
      batchStateRef.current = { cycleKey, known: idSet, batches: freshBatches };
      return freshBatches;
    }
    // Keep existing batches stable on Load more so in-flight reads are never cancelled.
    const added = ids.filter((id) => !prev.known.has(id));
    if (added.length === 0) return prev.batches;
    const nextKnown = new Set(prev.known);
    for (const id of added) nextKnown.add(id);
    const nextBatches = [...prev.batches, ...chunkIds(added, BATCH)];
    batchStateRef.current = { cycleKey, known: nextKnown, batches: nextBatches };
    return nextBatches;
  }, [active, cycleKey, focusVersion, key, revision]);

  const results = useQueries(
    {
      queries: batches.map((batch) => ({
        queryKey: [QUERY_PREFIX, cycleKey, batch.join(',')],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          runLimited(runtime, () =>
            listApplicationMail(batch, signal).catch((error) => {
              if (!signal.aborted) readAt.current = 0;
              throw error;
            }),
          ),
        enabled: active,
        ...LIVE_READ,
      })),
    },
    runtime.queryClient,
  );

  const visibleSet = useMemo(
    () => new Set(active ? key.split(',').filter(Boolean) : []),
    [active, key],
  );

  const shown = useRef(emptyMap);
  // Serialize data updates so the returned Map reference stays stable when nothing changed.
  const combined = useMemo(() => {
    if (!active) return emptyMap;
    const next = new Map<string, ApplicationMailSummary>();
    results.forEach((result, index) => {
      // Until a re-read answers, and when it fails, its roles keep their last badges.
      const rows =
        result.data ?? (batches[index] ?? []).flatMap((id) => shown.current.get(id) ?? []);
      for (const row of rows) {
        if (visibleSet.has(row.applicationId) && row.threads > 0) {
          next.set(row.applicationId, row);
        }
      }
    });
    return next;
  }, [active, batches, emptyMap, results, visibleSet]);
  useEffect(() => {
    shown.current = combined;
  }, [combined]);

  return active ? combined : emptyMap;
}
