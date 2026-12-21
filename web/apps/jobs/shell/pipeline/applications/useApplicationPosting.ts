import { useCallback, useEffect, useMemo, useState } from 'react';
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
  const [texts, setTexts] = useState<ReadonlyMap<string, string>>(new Map());
  const [failedId, setFailedId] = useState<string | null>(null);
  const { id, detailOmitted: omitted = false, capturedDescription = '' } = row;
  const text = omitted ? texts.get(id) : capturedDescription;
  const failed = failedId === id;
  const wanted = text === undefined && !failed;

  const keep = useCallback(
    (of: string, value: string) =>
      setTexts((before) => (before.get(of) === value ? before : new Map(before).set(of, value))),
    [],
  );
  useEffect(() => {
    if (!omitted) keep(id, capturedDescription);
  }, [omitted, id, capturedDescription, keep]);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    getApplication(id).then(
      (full) => live && keep(id, full?.capturedDescription ?? ''),
      () => live && setFailedId(id),
    );
    return () => {
      live = false;
    };
  }, [wanted, id, keep]);

  const app = useMemo(
    () => (omitted && text ? { ...row, capturedDescription: text } : row),
    [omitted, row, text],
  );
  return { app, loading: wanted, retry: failed ? () => setFailedId(null) : undefined };
}
