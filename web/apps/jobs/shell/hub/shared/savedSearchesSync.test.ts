/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getJobsSettings: vi.fn(),
  removeJobsSavedSearches: vi.fn(),
  listSavedSearchSettings: vi.fn(),
  createSavedSearch: vi.fn(),
}));

vi.mock('@jobs/platform/api/jobsSettingsApi', () => ({
  getJobsSettings: api.getJobsSettings,
  removeJobsSavedSearches: api.removeJobsSavedSearches,
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  listSavedSearchSettings: api.listSavedSearchSettings,
  createSavedSearch: api.createSavedSearch,
}));

import { migrateSavedSearchesToAccount } from './savedSearchesSync';
import {
  claimLocalSavedSearches,
  loadLocalSavedSearches,
  persistLocalSavedSearches,
} from '@jobs/store/guestPersistence/savedSearchesLocal';

const OWNER = 'profile-a';
const search = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Search ${id}`,
  filter: { q: id },
  createdAt: '2026-12-01T00:00:00Z',
  ...extra,
});

/** What the panel, the dashboard and alerts read: the account's saved searches. */
let table: { id: string; name: string; resumeId?: string | null }[];

function seedDevice(...rows: ReturnType<typeof search>[]): ReadonlySet<string> {
  persistLocalSavedSearches(rows);
  const ids = new Set(rows.map((row) => row.id));
  claimLocalSavedSearches(OWNER, ids);
  return ids;
}

const keepIds = (id: string | undefined) => id;

describe('migrateSavedSearchesToAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    table = [];
    api.getJobsSettings.mockResolvedValue({ savedSearches: [] });
    api.removeJobsSavedSearches.mockResolvedValue(true);
    api.listSavedSearchSettings.mockImplementation(async () => ({
      savedSearches: [...table],
      priorityAlertsAvailable: false,
    }));
    api.createSavedSearch.mockImplementation(
      async (input: { name: string; resumeId?: string | null }) => {
        const row = { ...input, id: `srv-${input.name}` };
        table.push(row);
        return { ok: true, data: row };
      },
    );
  });

  it('creates the device searches as saved searches on the account, then deletes each device copy', async () => {
    const ids = seedDevice(search('g1'), search('g2'));

    await expect(migrateSavedSearchesToAccount(OWNER, ids, keepIds)).resolves.toBe(2);

    expect(table.map((row) => row.name)).toEqual(['Search g1', 'Search g2']);
    expect(loadLocalSavedSearches(OWNER)).toEqual([]);
    expect(api.removeJobsSavedSearches).toHaveBeenCalledWith(new Set(['g1', 'g2']));
  });

  it('deletes a device copy only once its create succeeded, and keeps the ones that failed', async () => {
    const ids = seedDevice(search('g1'), search('g2'));
    let finishFirst!: () => void;
    api.createSavedSearch
      .mockImplementationOnce(
        (input: { name: string }) =>
          new Promise((resolve) => {
            finishFirst = () => {
              table.push({ id: 'srv-1', name: input.name });
              resolve({ ok: true, data: { id: 'srv-1', name: input.name } });
            };
          }),
      )
      .mockResolvedValueOnce({ ok: false, status: 503, error: 'offline' });

    const pass = migrateSavedSearchesToAccount(OWNER, ids, keepIds);
    await vi.waitFor(() => expect(api.createSavedSearch).toHaveBeenCalledOnce());
    expect(loadLocalSavedSearches(OWNER).map((s) => s.id)).toEqual(['g1', 'g2']);

    finishFirst();
    await expect(pass).resolves.toBe(1);
    expect(loadLocalSavedSearches(OWNER).map((s) => s.id)).toEqual(['g2']);
    expect(loadLocalSavedSearches(OWNER)[0]?.ownerProfileId).toBe(OWNER);
  });

  it("moves presets older clients left in the account's settings, without duplicating a name it already has", async () => {
    table = [{ id: 'srv-existing', name: 'Search old-2' }];
    api.getJobsSettings.mockResolvedValue({
      savedSearches: [search('old-1'), search('old-2'), { id: 'broken' }],
    });

    await expect(migrateSavedSearchesToAccount(OWNER, new Set(), keepIds)).resolves.toBe(0);

    expect(table.map((row) => row.name)).toEqual(['Search old-2', 'Search old-1']);
    expect(api.removeJobsSavedSearches).toHaveBeenCalledWith(new Set(['old-1', 'old-2']));
  });

  it("leaves another account's searches and ones outside this pass on the device", async () => {
    persistLocalSavedSearches([search('theirs')]);
    claimLocalSavedSearches('profile-b');
    const ids = seedDevice(search('mine'));
    persistLocalSavedSearches([search('later')]);

    await migrateSavedSearchesToAccount(OWNER, new Set([...ids, 'theirs']), keepIds);

    expect(table.map((row) => row.name)).toEqual(['Search mine']);
    expect(loadLocalSavedSearches('profile-b').map((s) => s.id)).toEqual(['later', 'theirs']);
  });

  it('sends the uploaded résumé id for a guest résumé, and none for one still on the device', async () => {
    const ids = seedDevice(
      search('uploaded', { resumeId: 'local-r1' }),
      search('kept', { resumeId: 'local-r2' }),
    );

    await migrateSavedSearchesToAccount(OWNER, ids, (id) =>
      id === 'local-r1' ? 'cloud-r1' : undefined,
    );

    expect(api.createSavedSearch).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Search uploaded', resumeId: 'cloud-r1' }),
    );
    expect(api.createSavedSearch).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Search kept', resumeId: null }),
    );
  });

  it('keeps every device search when the account cannot be read', async () => {
    const ids = seedDevice(search('g1'));
    api.listSavedSearchSettings.mockRejectedValue(new Error('offline'));
    api.getJobsSettings.mockRejectedValue(new Error('offline'));

    await expect(migrateSavedSearchesToAccount(OWNER, ids, keepIds)).resolves.toBe(0);

    expect(loadLocalSavedSearches(OWNER).map((s) => s.id)).toEqual(['g1']);
  });
});
