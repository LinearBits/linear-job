import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { APPLICATION_ROWS } from '@jobs/shell/jobs/data/applicationReads';
import {
  listApplicationsForJobs,
  type Application,
  type ApplicationCounts,
  type ApplicationsPage,
  type ApplicationStatus,
} from '@jobs/shell/jobs/data/jobsApi';

const PAGE_SIZE = 100;

export async function readPage(
  offset: number,
  limit = PAGE_SIZE,
): Promise<{ ok: true; page: ApplicationsPage } | { ok: false; error: string }> {
  const qs = new URLSearchParams({
    ...APPLICATION_ROWS,
    limit: String(limit),
    offset: String(offset),
  });
  const result = await platformFetchResult<ApplicationsPage>(`/api/jobs/applications?${qs}`);
  if (!result.ok) return { ok: false, error: result.error };
  return {
    ok: true,
    page: {
      applications: result.data?.applications ?? [],
      total: result.data?.total ?? 0,
      limit: result.data?.limit ?? limit,
      offset: result.data?.offset ?? offset,
      counts: result.data?.counts,
    },
  };
}

export type BoardRead =
  | {
      ok: true;
      rows: Application[];
      total: number;
      counts: ApplicationCounts | undefined;
      /** Where the next page starts. */
      next: number;
      done: boolean;
    }
  | { ok: false; error: string; next: number };

/**
 * Reads the board from its first page until as many rows as `shown` are read
 * again. Shown rows not reached yet stay in `rows`, so a refresh never empties
 * the board and fills it again. Stops once `onRead` returns false.
 */
export async function readBoard(
  shown: readonly Application[],
  onRead: (read: BoardRead) => boolean,
): Promise<void> {
  const fresh = new Map<string, Application>();
  let offset = 0;
  for (;;) {
    const result = await readPage(offset).catch(() => ({
      ok: false as const,
      error: 'Could not load applications. Try again.',
    }));
    if (!result.ok) {
      onRead({ ok: false, error: result.error, next: offset });
      return;
    }
    const { applications, total, counts } = result.page;
    for (const row of applications) if (!fresh.has(row.id)) fresh.set(row.id, row);
    const next = applications.length
      ? result.page.offset + applications.length
      : Math.max(total, offset);
    const done = next <= offset || next >= total || next >= shown.length;
    const waiting = done ? [] : shown.filter((row) => !fresh.has(row.id));
    if (!onRead({ ok: true, rows: [...fresh.values(), ...waiting], total, counts, next, done }))
      return;
    if (done) return;
    offset = next;
  }
}

/** Shift the server aggregate when one row changes status, so tiles stay honest. */
export function shiftCounts(
  counts: ApplicationCounts | undefined,
  before: ApplicationStatus | undefined,
  after: ApplicationStatus | undefined,
): ApplicationCounts | undefined {
  if (!counts || before === after) return counts;
  const next = { ...counts };
  if (before) next[before] = Math.max(0, (next[before] ?? 0) - 1);
  if (after) next[after] = (next[after] ?? 0) + 1;
  next.total = Math.max(0, next.total + (after ? 1 : 0) - (before ? 1 : 0));
  return next;
}

/** Job ids per lookup (the server reads at most this many). */
const TRACKED_LOOKUP_BATCH = 100;

/**
 * The stage each catalog job is tracked at: from the guest's own rows, or one
 * server read per hundred jobs. Untracked jobs are absent; null when a read failed.
 */
export async function readTrackedStatuses(
  jobIds: readonly string[],
  signedIn: boolean,
  rows: readonly Application[],
): Promise<ReadonlyMap<string, ApplicationStatus> | null> {
  const ids = [...new Set(jobIds.filter(Boolean))];
  if (!signedIn) {
    const wanted = new Set(ids);
    return new Map(
      rows.filter((row) => wanted.has(row.jobId)).map((row) => [row.jobId, row.status]),
    );
  }
  const found = new Map<string, ApplicationStatus>();
  for (let start = 0; start < ids.length; start += TRACKED_LOOKUP_BATCH) {
    const page = await listApplicationsForJobs(
      ids.slice(start, start + TRACKED_LOOKUP_BATCH),
    ).catch(() => null);
    if (!page) return null;
    for (const row of page) found.set(row.jobId, row.status);
  }
  return found;
}
