import { vi } from 'vitest';
import type { ManualWorkSearchActivity } from './manualActivities';
import type { WorkSearchImport, WorkSearchResult } from './workSearchApi';

/**
 * An in-memory stand-in for /api/jobs/work-search/activities with the
 * server's own rules: activities are keyed by the browser's id, a PUT
 * replaces, an upload never overwrites what the account holds, and a delete
 * of a missing id still succeeds. Tests use it as the mocked workSearchApi:
 *
 *   vi.mock('./workSearchApi', async () => (await import('./workSearchServer.testSupport')).fakeWorkSearchApi);
 *
 * `failNext` makes the next calls fail with a status (0 is offline).
 */
export const fakeWorkSearchServer = {
  rows: new Map<string, ManualWorkSearchActivity>(),
  failures: [] as Array<{ status: number; error: string }>,
  reset() {
    this.rows.clear();
    this.failures = [];
    for (const fn of Object.values(fakeWorkSearchApi)) fn.mockClear();
  },
  failNext(status: number, error = status === 0 ? 'Network error' : 'Request failed', times = 1) {
    for (let i = 0; i < times; i += 1) this.failures.push({ status, error });
  },
  list(): ManualWorkSearchActivity[] {
    return [...this.rows.values()].sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    );
  },
};

function failure(): { ok: false; status: number; error: string } | null {
  const next = fakeWorkSearchServer.failures.shift();
  return next ? { ok: false, ...next } : null;
}

function stored(a: ManualWorkSearchActivity, createdAt?: string): ManualWorkSearchActivity {
  return {
    ...a,
    createdAt: createdAt || a.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export const fakeWorkSearchApi = {
  listWorkSearchActivities: vi.fn(
    async (): Promise<WorkSearchResult<ManualWorkSearchActivity[]>> =>
      failure() ?? { ok: true, data: fakeWorkSearchServer.list() },
  ),
  putWorkSearchActivity: vi.fn(
    async (a: ManualWorkSearchActivity): Promise<WorkSearchResult<ManualWorkSearchActivity>> => {
      const failed = failure();
      if (failed) return failed;
      const existing = fakeWorkSearchServer.rows.get(a.id);
      const saved = stored(a, existing?.createdAt);
      fakeWorkSearchServer.rows.set(a.id, saved);
      return { ok: true, data: saved };
    },
  ),
  deleteWorkSearchActivity: vi.fn(async (id: string): Promise<WorkSearchResult<null>> => {
    const failed = failure();
    if (failed) return failed;
    fakeWorkSearchServer.rows.delete(id);
    return { ok: true, data: null };
  }),
  importWorkSearchActivities: vi.fn(
    async (list: ManualWorkSearchActivity[]): Promise<WorkSearchResult<WorkSearchImport>> => {
      const failed = failure();
      if (failed) return failed;
      const out: WorkSearchImport = { imported: [], existing: [], rejected: [], activities: [] };
      for (const a of list) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date) || Number.isNaN(Date.parse(a.date))) {
          out.rejected.push({ id: a.id, error: 'Pick the date you did this.' });
        } else if (fakeWorkSearchServer.rows.has(a.id)) {
          out.existing.push(a.id);
        } else {
          fakeWorkSearchServer.rows.set(a.id, stored(a));
          out.imported.push(a.id);
        }
      }
      out.activities = fakeWorkSearchServer.list();
      return { ok: true, data: out };
    },
  ),
};
