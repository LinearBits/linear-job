import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { getApplication, type Application } from '@jobs/shell/jobs/data/jobsApi';

export interface ApplicationPosting {
  /** The row with its job description, once that is known. */
  app: Application;
  loading: boolean;
  /** Reads the description again, when the last read of it failed. */
  retry?: (() => void) | undefined;
}

/**
 * List rows come without the captured job description, so the open application
 * reads its own. The text is kept here, apart from the board: a live update that
 * replaces the row with a short one cannot blank it.
 */
export function useApplicationPosting(row: Application): ApplicationPosting {
  const runtime = useAppRuntime();
  const [texts, setTexts] = useState<ReadonlyMap<string, string>>(new Map());
  const { id, detailOmitted: omitted = false, capturedDescription = '' } = row;
  const savedText = omitted ? texts.get(id) : capturedDescription;
  const needsFetch = omitted && savedText === undefined;

  const keep = useCallback(
    (of: string, value: string) =>
      setTexts((before) => (before.get(of) === value ? before : new Map(before).set(of, value))),
    [],
  );
  useEffect(() => {
    if (!omitted) keep(id, capturedDescription);
  }, [omitted, id, capturedDescription, keep]);

  const query = useQuery(
    {
      queryKey: ['jobs', 'application-posting', id],
      queryFn: async () => (await getApplication(id))?.capturedDescription ?? '',
      enabled: needsFetch,
      ...LIVE_READ,
    },
    runtime.queryClient,
  );

  const { data: fetched } = query;
  useEffect(() => {
    if (fetched !== undefined) keep(id, fetched);
  }, [id, fetched, keep]);

  const text = savedText !== undefined ? savedText : fetched;
  const failed = needsFetch && query.isError && !query.isFetching;
  const loading = needsFetch && text === undefined && !failed;

  const app = useMemo(
    () => (omitted && text ? { ...row, capturedDescription: text } : row),
    [omitted, row, text],
  );
  return { app, loading, retry: failed ? () => void query.refetch() : undefined };
}
