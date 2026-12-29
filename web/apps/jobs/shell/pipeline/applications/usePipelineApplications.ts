import { useCallback, useEffect, useRef, useState } from 'react';
import { track } from '@/lib/analytics/track';
import { useGuestMigrationRefresh } from '@jobs/hooks/useGuestMigrationRefresh';
import {
  createApplication,
  deleteApplicationResult,
  fetchJob,
  type Application,
  type ApplicationCounts,
  type ApplicationPatch,
  type ApplicationStatus,
} from '@jobs/shell/jobs/data/jobsApi';
import {
  createGuestApplicationByJobId,
  createGuestApplicationFromUrl,
  deleteGuestApplication,
  guestApplicationToApi,
  listGuestApplicationsAsApi,
  updateGuestApplication,
} from '@jobs/store/guestPersistence';
import {
  activeApplicationCount,
  isStagePromotion,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { publishActiveApplications } from '../pipelineBadges';
import { upsertApplicationByUrl, type ApplicationUrlInput } from './applicationsByUrlApi';
import { saveApplicationPatch, type ConflictResolver } from './applicationConflict';
import { fetchApplicationCounts } from '@jobs/shell/jobs/data/applicationReads';
import { readBoard, readPage, readTrackedStatuses, shiftCounts } from './pipelinePage';
import {
  appendRows,
  mergeChangedApplications,
  readChangedApplications,
  usePipelineLiveSync,
} from './usePipelineLiveSync';

import type { AddJobOptions, PipelineApplications, PipelineMutationResult } from './pipelineTypes';

export type { AddJobOptions, PipelineApplications, PipelineMutationResult } from './pipelineTypes';

/**
 * The candidate's applications: the server pipeline when signed in, the guest
 * store otherwise. Edits roll back on failure. Deletions await confirmation.
 */
export function usePipelineApplications(
  signedIn: boolean,
  /** Asks the person which version wins when a patch meets a newer row. */
  resolveConflict?: ConflictResolver,
  /** A direct link can open a row beyond the loaded pages. */
  linked?: Application | null,
): PipelineApplications {
  const linkedRef = useRef(linked);
  linkedRef.current = linked;
  const resolveRef = useRef(resolveConflict);
  resolveRef.current = resolveConflict;
  const [applications, setApplications] = useState<Application[]>([]);
  const [counts, setCounts] = useState<ApplicationCounts | undefined>();
  const [total, setTotal] = useState(0);
  const [nextOffset, setNextOffset] = useState(0);
  const [countsStale, setCountsStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const requestRef = useRef(0);
  /** True while the first-page read of a load or reload is in flight. */
  const readingRef = useRef(false);
  /** Stage moves and removals still on their way to the server. */
  const pendingWritesRef = useRef(0);
  /** A read was dropped for a pending write; read again once writes settle. */
  const rereadOwedRef = useRef(false);
  const morePending = useRef(false);
  const removedDuringPage = useRef(new Set<string>());
  const writeVersion = useRef(0);
  const countReadVersion = useRef(0);
  const offsetShift = useRef(0);
  const rowsRef = useRef<Application[]>([]);
  /** The rows on screen came from the account, not from this device. */
  const accountRowsRef = useRef(false);
  const rowMutations = useRef(new Map<string, Promise<PipelineMutationResult>>());
  const updateRows = useCallback((update: (rows: Application[]) => Application[]) => {
    const rows = update(rowsRef.current);
    rowsRef.current = rows;
    setApplications(rows);
  }, []);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  useGuestMigrationRefresh(reload);

  useEffect(() => {
    if (!signedIn) {
      ++requestRef.current;
      readingRef.current = false;
      accountRowsRef.current = false;
      morePending.current = false;
      offsetShift.current = 0;
      const rows = listGuestApplicationsAsApi();
      updateRows(() => rows);
      setTotal(rows.length);
      setNextOffset(rows.length);
      setCountsStale(false);
      setCounts(undefined);
      setError(null);
      setLoading(false);
      setLoadingMore(false);
      return;
    }
    const id = ++requestRef.current;
    offsetShift.current = 0;
    morePending.current = false;
    setLoading(true);
    setLoadingMore(false);
    setNextOffset(0);
    setCountsStale(false);
    setError(null);
    readingRef.current = true;
    // A move still on its way may land after the server answers this read (the
    // write settling first, then the old row arriving): read again once it lands.
    if (pendingWritesRef.current > 0) rereadOwedRef.current = true;
    void readBoard(accountRowsRef.current ? rowsRef.current : [], (read) => {
      if (id !== requestRef.current) return false;
      if (pendingWritesRef.current > 0) {
        // The read may predate a write still in flight; read again after it lands.
        readingRef.current = false;
        rereadOwedRef.current = true;
        return false;
      }
      if (read.ok) {
        accountRowsRef.current = true;
        updateRows(() => read.rows);
        setTotal(read.total);
        setCounts(read.counts);
        if (!read.done) return true;
      } else {
        // Rows kept from before may be gone by now: offer a full refresh.
        if (read.next > 0) setCountsStale(true);
        setError(read.error);
      }
      readingRef.current = false;
      setNextOffset(read.next);
      setLoading(false);
      return false;
    });
    return () => {
      ++requestRef.current;
    };
  }, [signedIn, updateRows, version]);

  /**
   * A change made while a reload's read is in flight: that read may have left
   * before the change reached the server, and would put the old row back. Drop
   * it now and read again once the change has landed.
   */
  const supersedeRead = useCallback((): (() => void) => {
    pendingWritesRef.current += 1;
    writeVersion.current += 1;
    if (readingRef.current) {
      ++requestRef.current;
      readingRef.current = false;
      rereadOwedRef.current = true;
    }
    let settled = false;
    return () => {
      if (settled) return;
      settled = true;
      pendingWritesRef.current -= 1;
      writeVersion.current += 1;
      if (pendingWritesRef.current === 0 && rereadOwedRef.current) {
        rereadOwedRef.current = false;
        // A read that started during the write is still out: drop it now, before
        // its answer (from before the write) can land ahead of the fresh read.
        if (readingRef.current) {
          ++requestRef.current;
          readingRef.current = false;
        }
        setVersion((value) => value + 1);
      }
    };
  }, []);

  // Keep the nav badge in step with every move, add, and removal on this page.
  useEffect(() => {
    if (loading || error) return;
    publishActiveApplications(activeApplicationCount(applications, counts));
  }, [applications, counts, error, loading]);

  const loadMore = useCallback(() => {
    if (!signedIn || loading || loadingMore || morePending.current || nextOffset >= total) return;
    const id = requestRef.current;
    const offset = nextOffset;
    const writesAtStart = writeVersion.current;
    const writingAtStart = pendingWritesRef.current > 0;
    const shiftAtStart = offsetShift.current;
    removedDuringPage.current.clear();
    morePending.current = true;
    setLoadingMore(true);
    void readPage(offset).then(
      (result) => {
        if (id !== requestRef.current) return;
        morePending.current = false;
        setLoadingMore(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setError(null);
        const pageRows = result.page.applications.filter(
          (row) => !removedDuringPage.current.has(row.id),
        );
        updateRows((previous) => appendRows(previous, pageRows));
        const countsCurrent = !writingAtStart && writesAtStart === writeVersion.current;
        if (countsCurrent) setTotal(result.page.total);
        const advanced = result.page.offset + pageRows.length + offsetShift.current - shiftAtStart;
        setNextOffset(
          result.page.applications.length === 0
            ? Math.max(result.page.total, total, advanced)
            : Math.max(0, advanced),
        );
        if (countsCurrent && result.page.counts) setCounts(result.page.counts);
      },
      () => {
        if (id !== requestRef.current) return;
        morePending.current = false;
        setLoadingMore(false);
        setError('Could not load more applications. Try again.');
      },
    );
  }, [loading, loadingMore, nextOffset, signedIn, total, updateRows]);

  const replaceRow = useCallback(
    (row: Application) => {
      updateRows((previous) => {
        const index = previous.findIndex((item) => item.id === row.id);
        if (index === -1) return [row, ...previous];
        const next = previous.slice();
        next[index] = row;
        return next;
      });
    },
    [updateRows],
  );

  const mutateRow = useCallback((id: string, change: () => Promise<PipelineMutationResult>) => {
    const queue = rowMutations.current;
    const previous = queue.get(id);
    const next = previous ? previous.then(change, change) : change();
    queue.set(id, next);
    const clear = () => {
      if (queue.get(id) === next) queue.delete(id);
    };
    void next.then(clear, clear);
    return next;
  }, []);
  const rereadCounts = useCallback(() => {
    const request = requestRef.current;
    const countRead = ++countReadVersion.current;
    const writesAtStart = writeVersion.current;
    const writingAtStart = pendingWritesRef.current > 0;
    const isCurrent = () =>
      request === requestRef.current && countRead === countReadVersion.current;
    void fetchApplicationCounts()
      .catch(() => null)
      .then((read) => {
        if (!isCurrent()) return;
        if (!read || writingAtStart || writesAtStart !== writeVersion.current) {
          setCountsStale(true);
          return;
        }
        setTotal(read.total);
        setCounts(read);
        setCountsStale(false);
      });
  }, []);

  const patch = useCallback(
    (id: string, change: ApplicationPatch, base?: Application) =>
      mutateRow(id, async () => {
        const listed = rowsRef.current.find((row) => row.id === id);
        const before =
          listed ?? (signedIn && linkedRef.current?.id === id ? linkedRef.current : null);
        if (!before) return { ok: false, error: 'This application is no longer on your board.' };
        const optimistic: Application = {
          ...before,
          ...change,
          ...(change.status === 'applied' && !before.appliedAt
            ? { appliedAt: new Date().toISOString() }
            : {}),
          updatedAt: new Date().toISOString(),
        } as Application;
        if (listed) {
          replaceRow(optimistic);
          setCounts((current) => shiftCounts(current, before.status, optimistic.status));
        }
        const rereadAfter = signedIn ? supersedeRead() : () => {};
        let error = 'Could not save that change. Try again.';
        let refreshCounts = false;
        try {
          if (signedIn) {
            const from = base?.id === id ? base : before;
            const result = await saveApplicationPatch(id, change, from, resolveRef.current);
            const saved = result.ok ? result.data : result.current;
            if (saved) {
              refreshCounts =
                saved.historyReason !== before.historyReason ||
                saved.appliedAt !== before.appliedAt;
              // A successful edit promotes a linked row to the newest page.
              // Don't count it twice if Load more has reached it in the meantime.
              const current = rowsRef.current.find((row) => row.id === id);
              if (!current) {
                offsetShift.current += 1;
                setNextOffset((value) => value + 1);
              }
              replaceRow(saved);
              setCounts((counts) =>
                shiftCounts(counts, current?.status ?? before.status, saved.status),
              );
            }
            if (result.ok) {
              const resolution = result.resolution ? { resolution: result.resolution } : {};
              return { ok: true, application: result.data, ...resolution };
            }
            if (saved) return { ok: false, error: result.error };
            error = result.error;
          } else {
            const updated = updateGuestApplication(id, change);
            if (updated) {
              replaceRow(guestApplicationToApi(updated));
              return { ok: true };
            }
          }
        } catch {
          // Roll back below for both rejected requests and storage failures.
        } finally {
          rereadAfter();
          if (refreshCounts && !readingRef.current) rereadCounts();
        }
        if (listed) {
          replaceRow(before);
          setCounts((current) => shiftCounts(current, optimistic.status, before.status));
        }
        return { ok: false, error };
      }),
    [mutateRow, replaceRow, signedIn, supersedeRead, rereadCounts],
  );

  const move = useCallback(
    async (id: string, status: ApplicationStatus): Promise<PipelineMutationResult> => {
      const result = await patch(id, { status });
      if (result.ok && result.resolution !== 'theirs') {
        track('jobs_application_move', { signed_in: signedIn ? 'yes' : 'no' });
        if (status === 'applied') track('jobs_apply', { signed_in: signedIn ? 'yes' : 'no' });
      }
      return result;
    },
    [patch, signedIn],
  );

  const remove = useCallback(
    (id: string) =>
      mutateRow(id, async () => {
        const listed = rowsRef.current.find((row) => row.id === id);
        const before =
          listed ?? (signedIn && linkedRef.current?.id === id ? linkedRef.current : null);
        if (!before) return { ok: false, error: 'This application is no longer on your board.' };
        const rereadAfter = signedIn ? supersedeRead() : () => {};
        let result: PipelineMutationResult;
        try {
          result = signedIn
            ? await deleteApplicationResult(id)
            : deleteGuestApplication(id)
              ? { ok: true }
              : { ok: false, error: 'Could not remove this application. Try again.' };
        } catch {
          result = { ok: false, error: 'Could not remove this application. Try again.' };
        } finally {
          rereadAfter();
        }
        if (!result.ok) return { ok: false, error: result.error };
        if (morePending.current) removedDuringPage.current.add(id);
        // Keep the sheet mounted while the server decides. Removing it earlier
        // would trigger a second, racing deep-link read and lose the error.
        const current = rowsRef.current.find((row) => row.id === id);
        if (current) {
          updateRows((previous) => previous.filter((row) => row.id !== id));
          if (signedIn) {
            offsetShift.current -= 1;
            setNextOffset((value) => Math.max(0, value - 1));
          }
        }
        setCounts((counts) => shiftCounts(counts, current?.status ?? before.status, undefined));
        setTotal((value) => Math.max(0, value - 1));
        return { ok: true };
      }),
    [mutateRow, signedIn, supersedeRead, updateRows],
  );

  const added = useCallback(
    (row: Application, created = true) => {
      if (signedIn) {
        // A pre-create reload can still be in flight when Quick Add returns.
        const settle = supersedeRead();
        settle();
      }
      const existing = rowsRef.current.find((item) => item.id === row.id);
      replaceRow(row);
      if (existing && existing.status !== row.status) {
        setCounts((current) => shiftCounts(current, existing.status, row.status));
      }
      if (!existing) {
        if (signedIn) {
          offsetShift.current += 1;
          setNextOffset((value) => value + 1);
        }
        if (created) {
          setTotal((value) => value + 1);
          setCounts((current) => shiftCounts(current, undefined, row.status));
        }
      }
      if (signedIn && !created) rereadCounts();
      track('jobs_job_save', { signed_in: signedIn ? 'yes' : 'no' });
    },
    [replaceRow, rereadCounts, signedIn, supersedeRead],
  );

  /**
   * Reads changed applications again and merges them in (live sync): a newer
   * save replaces the row (an open editor keeps its draft and base, so its save
   * still merges), a gone one leaves, a new one joins. A row with a change of
   * this tab's still in flight, or a board mid-reload, is left to that write or read.
   */
  const refreshRows = useCallback(
    async (ids: readonly string[]): Promise<boolean> => {
      if (!signedIn || ids.length === 0) return true;
      const request = requestRef.current;
      const writes = writeVersion.current;
      const fresh = await readChangedApplications(ids);
      if (request !== requestRef.current || readingRef.current || writes !== writeVersion.current)
        return false;
      if (linkedRef.current && fresh.get(linkedRef.current.id) === null) {
        reload();
        return true;
      }
      let missing = false;
      for (const [id, row] of fresh) {
        if (row !== null || rowMutations.current.has(id)) continue;
        missing = true;
        if (morePending.current) removedDuringPage.current.add(id);
      }
      const merged = mergeChangedApplications(rowsRef.current, fresh, rowMutations.current);
      if (merged.rows !== rowsRef.current || missing) {
        const changedDatesOrHistory = rowsRef.current.some((old) => {
          const next = fresh.get(old.id);
          return (
            next && (next.appliedAt !== old.appliedAt || next.historyReason !== old.historyReason)
          );
        });
        writeVersion.current += 1;
        updateRows(() => merged.rows);
        if (merged.moves.length) {
          setCounts((counts) =>
            merged.moves.reduce((value, [from, to]) => shiftCounts(value, from, to), counts),
          );
        }
        if (merged.shift) {
          offsetShift.current += merged.shift;
          setNextOffset((value) => Math.max(0, value + merged.shift));
        }
        if (merged.resized || missing || changedDatesOrHistory) rereadCounts();
      }
      if (fresh.size < ids.length) setCountsStale(true);
      return true;
    },
    [reload, rereadCounts, signedIn, updateRows],
  );
  const failed = error !== null;
  usePipelineLiveSync({ signedIn, loading, failed, rows: rowsRef, refreshRows, reload });

  const trackedStatuses = useCallback(
    (jobIds: readonly string[]) => readTrackedStatuses(jobIds, signedIn, rowsRef.current),
    [signedIn],
  );

  const addJob = useCallback(
    async (jobId: string, options: AddJobOptions = {}): Promise<PipelineMutationResult> => {
      // A stage only ever moves a tracked job forward: re-adding (an import, say)
      // must not take an Offer back to Applied or reopen a closed role. Saved is
      // what a new row starts as, so sending it could only move a row back. The
      // server enforces the same rule; this keeps the request honest.
      let status = options.status === 'saved' ? undefined : options.status;
      const current =
        options.tracked !== undefined
          ? options.tracked
          : rowsRef.current.find((row) => row.jobId === jobId)?.status;
      if (status && current && !isStagePromotion(current, status)) status = undefined;
      const appliedAt = status === 'applied' ? options.appliedAt : undefined;
      if (signedIn) {
        const result = await createApplication(jobId, status, appliedAt);
        if (!result.ok) {
          return {
            ok: false,
            error: result.status === 404 ? 'That posting is no longer listed.' : result.error,
          };
        }
        const previous =
          rowsRef.current.find((row) => row.id === result.data.id)?.status ?? current ?? undefined;
        added(result.data, result.created);
        if (options.resumeId && result.data.resumeId !== options.resumeId) {
          const saved = await patch(
            result.data.id,
            {
              resumeId: options.resumeId,
              ...(result.data.resumeVariantId ? { resumeVariantId: null } : {}),
            },
            result.data,
          );
          if (!saved.ok || saved.application?.resumeId !== options.resumeId) {
            return {
              ok: false,
              error:
                'The job is on your tracker, but the selected résumé was not attached.' +
                (saved.ok ? '' : ' ' + saved.error),
            };
          }
        }
        return {
          ok: true,
          ...(result.created === undefined ? {} : { created: result.created }),
          status: result.data.status,
          ...(previous ? { previous } : {}),
        };
      }
      const known = rowsRef.current.find((row) => row.jobId === jobId)?.status;
      const job = await fetchJob(jobId);
      if (!job.ok) return { ok: false, error: 'That posting is no longer listed.' };
      const row = guestApplicationToApi(
        createGuestApplicationByJobId(
          jobId,
          job.job.title,
          job.job.companyName,
          status ?? 'saved',
          appliedAt,
        ),
      );
      added(row);
      return {
        ok: true,
        created: !known,
        status: row.status,
        ...(known ? { previous: known } : {}),
      };
    },
    [added, patch, signedIn],
  );

  const addUrl = useCallback(
    async (input: ApplicationUrlInput): Promise<PipelineMutationResult> => {
      if (!signedIn) {
        const row = guestApplicationToApi(createGuestApplicationFromUrl(input));
        added(row);
        return { ok: true, status: row.status };
      }
      const result = await upsertApplicationByUrl(input);
      if (!result.ok) return { ok: false, error: result.error };
      const previous = rowsRef.current.find((row) => row.id === result.data.id)?.status;
      added(result.data, result.created);
      return {
        ok: true,
        ...(result.created === undefined ? {} : { created: result.created }),
        status: result.data.status,
        application: result.data,
        ...(previous ? { previous } : {}),
      };
    },
    [added, signedIn],
  );

  return {
    applications,
    counts,
    total,
    loading,
    loadingMore,
    error,
    hasMore: signedIn && !loading && nextOffset < total,
    needsRefresh:
      signedIn &&
      !loading &&
      !loadingMore &&
      !error &&
      (countsStale || (nextOffset >= total && applications.length < total)),
    reload,
    loadMore,
    move,
    patch,
    remove,
    addJob,
    addUrl,
    trackedStatuses,
  };
}
