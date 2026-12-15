import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';

export const JOB_COMPARE_LIMIT = 4;

export function useJobComparison({
  applicationsByJob,
  onSave,
  onSaved,
}: {
  applicationsByJob: Map<string, Application>;
  onSave: (jobId: string) => Promise<string | null>;
  /** Called once per bulk save with how many roles it saved. */
  onSaved?: (count: number) => void;
}) {
  const [selected, setSelected] = useState<Map<string, JobSummary>>(new Map());
  const [compareOpen, setCompareOpen] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const bulkSaveInFlightRef = useRef(false);

  const toggleSelect = useCallback((job: JobSummary) => {
    setBulkError(null);
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(job.id)) next.delete(job.id);
      else if (next.size < JOB_COMPARE_LIMIT) next.set(job.id, job);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setBulkError(null);
    setSelected(new Map());
  }, []);

  const removeSelected = useCallback((jobId: string) => {
    setBulkError(null);
    setSelected((current) => {
      const next = new Map(current);
      next.delete(jobId);
      return next;
    });
  }, []);

  const selectedJobs = useMemo(() => [...selected.values()], [selected]);
  const unsavedSelectedCount = useMemo(
    () => selectedJobs.filter((job) => !applicationsByJob.has(job.id)).length,
    [applicationsByJob, selectedJobs],
  );

  const bulkSave = useCallback(async () => {
    if (bulkSaveInFlightRef.current) return;
    bulkSaveInFlightRef.current = true;
    setBulkSaving(true);
    setBulkError(null);

    const snapshot = [...selected.values()];
    const failed = new Map<string, string>();
    let saved = 0;
    for (const job of snapshot) {
      if (applicationsByJob.has(job.id)) continue;
      try {
        const error = await onSave(job.id);
        if (error) failed.set(job.id, error);
        else saved += 1;
      } catch (error) {
        failed.set(job.id, error instanceof Error ? error.message : 'Could not save this job.');
      }
    }
    if (saved > 0) onSaved?.(saved);

    setSelected((current) => {
      const next = new Map(current);
      for (const job of snapshot) {
        if (!failed.has(job.id)) next.delete(job.id);
      }
      return next;
    });
    if (failed.size > 0) {
      const firstError = failed.values().next().value;
      setBulkError(
        failed.size === 1
          ? (firstError ?? 'Could not save the selected job.')
          : `${failed.size} selected jobs could not be saved. Try again.`,
      );
    }
    setBulkSaving(false);
    bulkSaveInFlightRef.current = false;
  }, [applicationsByJob, onSave, onSaved, selected]);

  useEffect(() => {
    if (selected.size < 2) setCompareOpen(false);
  }, [selected.size]);

  const openCompare = useCallback(() => {
    if (selected.size >= 2) setCompareOpen(true);
  }, [selected.size]);
  const closeCompare = useCallback(() => setCompareOpen(false), []);

  return {
    bulkError,
    bulkSave,
    bulkSaving,
    clearSelection,
    closeCompare,
    compareOpen,
    openCompare,
    removeSelected,
    selected,
    selectedJobs,
    toggleSelect,
    unsavedSelectedCount,
  };
}
