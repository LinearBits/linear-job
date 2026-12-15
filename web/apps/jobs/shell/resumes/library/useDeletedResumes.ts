import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DELETED_RESUME_RETENTION_DAYS,
  listDeletedResumesResult,
  type DeletedResumeSummary,
} from '../data/resumesApi';

export interface DeletedResumesState {
  items: DeletedResumeSummary[];
  retentionDays: number;
  refresh: () => Promise<void>;
  remove: (id: string) => void;
}

/**
 * The account's recently deleted résumés. Device-only drafts are deleted for
 * good, so with `enabled` false the list stays empty and nothing is fetched.
 * A failed read leaves the last list in place: the section is a convenience,
 * and Undo on the deletion notice does not depend on it.
 */
export function useDeletedResumes(enabled: boolean): DeletedResumesState {
  const [items, setItems] = useState<DeletedResumeSummary[]>([]);
  const [retentionDays, setRetentionDays] = useState(DELETED_RESUME_RETENTION_DAYS);
  const requestRef = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    if (!enabled) {
      setItems([]);
      return;
    }
    const res = await listDeletedResumesResult();
    if (request !== requestRef.current || !res.ok) return;
    setItems(res.data.resumes);
    setRetentionDays(res.data.retentionDays);
  }, [enabled]);

  useEffect(() => {
    void refresh();
    return () => {
      requestRef.current += 1;
    };
  }, [refresh]);

  const remove = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return { items, retentionDays, refresh, remove };
}
