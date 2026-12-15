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
import { isActiveStatus, isStagePromotion } from '@jobs/shell/hub/applications/pipelineMeta';
import { publishActiveApplications } from '../pipelineBadges';
import { upsertApplicationByUrl, type ApplicationUrlInput } from './applicationsByUrlApi';
import { saveApplicationPatch, type ConflictResolver } from './applicationConflict';
import { readPage, readTrackedStatuses, shiftCounts } from './pipelinePage';
import { isNewerRow, readChangedApplications, usePipelineLiveSync } from './usePipelineLiveSync';

export type PipelineMutationResult =
  | {
      ok: true;
      /** Adds only: false when the role was already tracked (nothing new was added). */
      created?: boolean;
      /** Adds only: the stage the role is tracked at after the call. */
      status?: ApplicationStatus;
      /** Adds only: the stage a role already on the board had before the call, when known. */
      previous?: ApplicationStatus;
      /** The created or saved application record when available. */
      application?: Application;
      /** Patches only: the row changed elsewhere and the person kept that version. */
      resolution?: 'theirs';
    }
  | { ok: false; error: string };

export interface PipelineApplications {
  applications: Application[];
  /** Server pipeline aggregate; absent for guests (count loaded rows instead). */
  counts: ApplicationCounts | undefined;
  total: number;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  needsRefresh: boolean;
  reload: () => void;
  loadMore: () => void;
  move: (id: string, status: ApplicationStatus) => Promise<PipelineMutationResult>;
  /** `base`: the row the edit started from (an editor's); the row as it is now when omitted. */
  patch: (
    id: string,
    patch: ApplicationPatch,
    base?: Application,
  ) => Promise<PipelineMutationResult>;
  remove: (id: string) => Promise<PipelineMutationResult>;
  addJob: (jobId: string, options?: AddJobOptions) => Promise<PipelineMutationResult>;
  addUrl: (input: ApplicationUrlInput) => Promise<PipelineMutationResult>;
  /**
   * The stage each catalog job is tracked at, in one read per hundred jobs (an
   * import asks once, not per row). Untracked jobs are absent; null when the
   * read failed.
   */
  trackedStatuses: (
    jobIds: readonly string[],
  ) => Promise<ReadonlyMap<string, ApplicationStatus> | null>;
}

export interface AddJobOptions {
  status?: ApplicationStatus;
  appliedAt?: string;
  /**
   * What the server says this job is tracked at (from `trackedStatuses`): a
   * stage, or null when it is not tracked. Left out when that read failed or
   * was not made; the board's row is the fallback then.
   */
  tracked?: ApplicationStatus | null;
}

/**
 * The candidate's applications: the server pipeline when signed in, the guest
 * store otherwise. Every mutation is optimistic and rolls back on failure.
 */
export function usePipelineApplications(
  signedIn: boolean,
  /** Asks the person which version wins when a patch meets a newer row. */
  resolveConflict?: ConflictResolver,
): PipelineApplications {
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
  const writeVersion = useRef(0);
  const countReadVersion = useRef(0);
  const offsetShift = useRef(0);
  const rowsRef = useRef<Application[]>([]);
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
    const shiftAtStart = offsetShift.current;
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
    void readPage(0).then(
      (result) => {
        if (id !== requestRef.current) return;
        readingRef.current = false;
        if (pendingWritesRef.current > 0) {
          // The read may predate a write still in flight; read again after it lands.
          rereadOwedRef.current = true;
          return;
        }
        setLoading(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        updateRows(() => result.page.applications);
        setTotal(result.page.total);
        const advanced =
          result.page.offset + result.page.applications.length + offsetShift.current - shiftAtStart;
        setNextOffset(
          result.page.applications.length === 0 ? Math.max(result.page.total, advanced) : advanced,
        );
        setCounts(result.page.counts);
      },
      () => {
        if (id !== requestRef.current) return;
        readingRef.current = false;
        setLoading(false);
        setError('Could not load applications. Try again.');
      },
    );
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
    publishActiveApplications(
      counts
        ? (counts.tentative ?? 0) +
            counts.saved +
            counts.applied +
            counts.interviewing +
            counts.offer
        : applications.filter((row) => isActiveStatus(row.status)).length,
    );
  }, [applications, counts, error, loading]);

  const loadMore = useCallback(() => {
    if (!signedIn || loading || loadingMore || morePending.current || nextOffset >= total) return;
    const id = requestRef.current;
    const offset = nextOffset;
    const writesAtStart = writeVersion.current;
    const writingAtStart = pendingWritesRef.current > 0;
    const shiftAtStart = offsetShift.current;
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
        updateRows((previous) => {
          const seen = new Set(previous.map((row) => row.id));
          return [...previous, ...result.page.applications.filter((row) => !seen.has(row.id))];
        });
        const countsCurrent = !writingAtStart && writesAtStart === writeVersion.current;
        if (countsCurrent) setTotal(result.page.total);
        const advanced =
          result.page.offset + result.page.applications.length + offsetShift.current - shiftAtStart;
        setNextOffset(
          result.page.applications.length === 0 || advanced <= offset
            ? Math.max(result.page.total, total, advanced)
            : advanced,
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
  const patch = useCallback(
    (id: string, change: ApplicationPatch, base?: Application) =>
      mutateRow(id, async () => {
        const before = rowsRef.current.find((row) => row.id === id);
        if (!before) return { ok: false, error: 'This application is no longer on your board.' };
        const optimistic: Application = {
          ...before,
          ...change,
          ...(change.status === 'applied' && !before.appliedAt
            ? { appliedAt: new Date().toISOString() }
            : {}),
          updatedAt: new Date().toISOString(),
        } as Application;
        replaceRow(optimistic);
        setCounts((current) => shiftCounts(current, before.status, optimistic.status));
        const rereadAfter = signedIn ? supersedeRead() : () => {};
        let error = 'Could not save that change. Try again.';
        try {
          if (signedIn) {
            const from = base?.id === id ? base : before;
            const result = await saveApplicationPatch(id, change, from, resolveRef.current);
            const saved = result.ok ? result.data : result.current;
            if (saved) {
              replaceRow(saved);
              setCounts((current) => shiftCounts(current, optimistic.status, saved.status));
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
        }
        replaceRow(before);
        setCounts((current) => shiftCounts(current, optimistic.status, before.status));
        return { ok: false, error };
      }),
    [mutateRow, replaceRow, signedIn, supersedeRead],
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
        const before = rowsRef.current.find((row) => row.id === id);
        if (!before) return { ok: true };
        updateRows((previous) => previous.filter((row) => row.id !== id));
        if (signedIn) {
          offsetShift.current -= 1;
          setNextOffset((value) => Math.max(0, value - 1));
        }
        setCounts((current) => shiftCounts(current, before.status, undefined));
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
        if (result.ok) {
          setTotal((value) => Math.max(0, value - 1));
          return { ok: true };
        }
        replaceRow(before);
        if (signedIn) {
          offsetShift.current += 1;
          setNextOffset((value) => value + 1);
        }
        setCounts((current) => shiftCounts(current, undefined, before.status));
        return { ok: false, error: result.error };
      }),
    [mutateRow, replaceRow, signedIn, supersedeRead, updateRows],
  );

  /** Reads the server's totals again after a row whose effect on them is unknown. */
  const rereadCounts = useCallback(() => {
    const request = requestRef.current;
    const countRead = ++countReadVersion.current;
    const writesAtStart = writeVersion.current;
    const writingAtStart = pendingWritesRef.current > 0;
    const isCurrent = () =>
      request === requestRef.current && countRead === countReadVersion.current;
    void readPage(0, 1).then(
      (result) => {
        if (!isCurrent()) return;
        if (!result.ok || writingAtStart || writesAtStart !== writeVersion.current) {
          setCountsStale(true);
          return;
        }
        setTotal(result.page.total);
        if (result.page.counts) setCounts(result.page.counts);
        setCountsStale(false);
      },
      () => {
        if (isCurrent()) setCountsStale(true);
      },
    );
  }, []);

  const added = useCallback(
    (row: Application, created = true) => {
      if (signedIn) writeVersion.current += 1;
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
    [replaceRow, rereadCounts, signedIn],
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
      const fresh = await readChangedApplications(ids);
      if (request !== requestRef.current || readingRef.current) return false;
      let unknownRows = false;
      for (const [id, row] of fresh) {
        if (rowMutations.current.has(id)) continue;
        const current = rowsRef.current.find((item) => item.id === id);
        if (row && current && !isNewerRow(row, current)) continue;
        if (!row && !current) continue;
        writeVersion.current += 1;
        if (!row) {
          updateRows((previous) => previous.filter((item) => item.id !== id));
          offsetShift.current -= 1;
          setNextOffset((value) => Math.max(0, value - 1));
          unknownRows = true;
          continue;
        }
        replaceRow(row);
        if (current) {
          setCounts((counts) => shiftCounts(counts, current.status, row.status));
        } else {
          offsetShift.current += 1;
          setNextOffset((value) => value + 1);
          unknownRows = true;
        }
      }
      if (unknownRows) rereadCounts();
      return true;
    },
    [replaceRow, rereadCounts, signedIn, updateRows],
  );
  usePipelineLiveSync({ signedIn, loading, rows: rowsRef, refreshRows, reload });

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
    [added, signedIn],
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
