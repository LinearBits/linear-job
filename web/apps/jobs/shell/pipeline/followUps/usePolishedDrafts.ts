import { useCallback, useState } from 'react';
import type { FollowUpQueueItem } from '@jobs/shell/jobs/data/featuresApi';
import type { FollowUpHistoryResponse } from '@jobs/shell/jobs/data/followUpsHistoryApi';
import { itemKey } from '../applications/FollowUpRow';

/**
 * Polished drafts by follow-up. The server returns a polished draft but keeps none,
 * so a reload would bring the first one back.
 */
export function usePolishedDrafts() {
  const [drafts, setDrafts] = useState(
    () => new Map<string, { from: string; subject: string; body: string }>(),
  );

  const withPolished = useCallback(
    (next: FollowUpHistoryResponse): FollowUpHistoryResponse => {
      const keep = (row: FollowUpQueueItem) => {
        const draft = drafts.get(itemKey(row));
        return draft && draft.from === row.suggestedBody
          ? { ...row, suggestedSubject: draft.subject, suggestedBody: draft.body }
          : row;
      };
      return { ...next, due: next.due.map(keep), upcoming: next.upcoming.map(keep) };
    },
    [drafts],
  );

  const keepPolished = useCallback(
    (updated: FollowUpQueueItem, shown: FollowUpQueueItem[] = []) => {
      const key = itemKey(updated);
      const before = shown.find((row) => itemKey(row) === key)?.suggestedBody;
      setDrafts((current) => {
        const kept = current.get(key);
        // Polishing a polished draft again still answers the server's first one.
        const from = kept && (before === undefined || kept.body === before) ? kept.from : before;
        if (from === undefined) return current;
        return new Map(current).set(key, {
          from,
          subject: updated.suggestedSubject,
          body: updated.suggestedBody,
        });
      });
    },
    [],
  );

  return { withPolished, keepPolished };
}
