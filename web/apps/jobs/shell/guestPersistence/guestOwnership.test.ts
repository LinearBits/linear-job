/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';

const api = {
  listApplications: vi.fn(),
  createApplication: vi.fn(),
  updateApplication: vi.fn(),
  uploadResume: vi.fn(),
  createResumeFromMapping: vi.fn(),
  getGuestResumeFile: vi.fn(),
  updateResume: vi.fn(),
  listResumesResult: vi.fn(),
  createAnswer: vi.fn(),
  createCoverLetter: vi.fn(),
  getJobsSettings: vi.fn(),
  removeJobsSavedSearches: vi.fn(),
  listSavedSearchSettings: vi.fn(),
  createSavedSearch: vi.fn(),
};

vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  listApplications: (...args: unknown[]) => api.listApplications(...args),
  createApplication: (...args: unknown[]) => api.createApplication(...args),
  updateApplication: (...args: unknown[]) => api.updateApplication(...args),
  listSavedSearchSettings: (...args: unknown[]) => api.listSavedSearchSettings(...args),
  createSavedSearch: (...args: unknown[]) => api.createSavedSearch(...args),
}));
vi.mock('@jobs/store/guestPersistence/resumeFiles', () => ({
  getGuestResumeFile: () => api.getGuestResumeFile(),
  deleteGuestResumeFile: async () => true,
}));
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  getResumeAiRoute: async () => ({ ok: true, data: { available: true, source: 'byok' } }),
  createResumeFromMapping: (...args: unknown[]) => api.createResumeFromMapping(...args),
  uploadResume: (...args: unknown[]) => api.uploadResume(...args),
  updateResume: (...args: unknown[]) => api.updateResume(...args),
  listResumesResult: (...args: unknown[]) => api.listResumesResult(...args),
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  createAnswer: (...args: unknown[]) => api.createAnswer(...args),
  createCoverLetter: (...args: unknown[]) => api.createCoverLetter(...args),
}));
vi.mock('@jobs/shell/pipeline/applications/applicationsByUrlApi', () => ({
  upsertApplicationByUrl: vi.fn(),
}));
vi.mock('@jobs/platform/api/jobsSettingsApi', () => ({
  getJobsSettings: (...args: unknown[]) => api.getJobsSettings(...args),
  removeJobsSavedSearches: (...args: unknown[]) => api.removeJobsSavedSearches(...args),
}));

const blob = (items: unknown[]) => JSON.stringify({ schemaVersion: 1, items });
const at = '2026-12-01T00:00:00Z';

/** A guest's tracked job, résumé, letter and answer, saved before any sign-in. */
function seedGuestDevice(): void {
  localStorage.setItem(
    STORAGE_KEYS.GUEST_APPLICATIONS,
    blob([
      {
        id: 'local-app-1',
        jobId: 'job-1',
        status: 'saved',
        notes: '',
        resumeId: null,
        resumeVariantId: null,
        jobTitle: 'Backend Engineer',
        jobCompany: 'Acme',
        appliedAt: null,
        createdAt: at,
        updatedAt: at,
      },
    ]),
  );
  localStorage.setItem(
    STORAGE_KEYS.GUEST_RESUMES,
    blob([
      {
        id: 'local-resume-1',
        title: 'My résumé',
        originalFilename: 'cv.txt',
        contentType: 'text/plain',
        mapping: {
          contact: { name: 'Ada', email: '', phone: '', location: '', links: [] },
          summary: 'Go engineer',
          skills: [],
          experience: [],
          projects: [],
          education: [],
          certifications: [],
        },
        isPublic: false,
        createdAt: at,
        updatedAt: at,
      },
    ]),
  );
  localStorage.setItem(
    STORAGE_KEYS.GUEST_COVER_LETTERS,
    blob([
      {
        id: 'local-letter-1',
        jobId: null,
        title: 'Letter',
        jobTitle: '',
        jobCompany: '',
        body: 'Dear team',
        tone: 'warm',
        createdAt: at,
        updatedAt: at,
      },
    ]),
  );
  localStorage.setItem(
    STORAGE_KEYS.GUEST_ANSWERS,
    blob([
      {
        id: 'local-answer-1',
        category: 'general',
        question: 'Why us?',
        answer: 'Because.',
        isDefault: false,
        createdAt: at,
        updatedAt: at,
      },
    ]),
  );
}

async function loadModules() {
  vi.resetModules();
  const [migrator, applications, resumes, letters, answers, pending, searches] = await Promise.all([
    import('./migrateGuestData'),
    import('@jobs/store/guestPersistence/applicationsStore'),
    import('@jobs/store/guestPersistence/resumesStore'),
    import('@jobs/store/guestPersistence/coverLettersStore'),
    import('@jobs/store/guestPersistence/answersStore'),
    import('@jobs/store/guestPersistence/pendingSummary'),
    import('@jobs/store/guestPersistence/savedSearchesLocal'),
  ]);
  return {
    ...migrator,
    ...applications,
    ...resumes,
    ...letters,
    ...answers,
    ...pending,
    ...searches,
  };
}

const search = (id: string) => ({
  id,
  name: `Search ${id}`,
  filter: { q: id },
  createdAt: at,
});

type Row = { id: string; name: string };

/**
 * Each account's saved searches, the table the panel, dashboard and alerts
 * read, and the presets older clients left in its `jobs.savedSearches` settings.
 */
function accountSearches(
  tables: Record<string, Row[]>,
  presets: Record<string, Row[]>,
  who: () => string,
) {
  api.listSavedSearchSettings.mockImplementation(async () => ({
    savedSearches: [...(tables[who()] ?? [])],
    priorityAlertsAvailable: false,
  }));
  api.createSavedSearch.mockImplementation(async (input: { name: string }) => {
    const row = { ...input, id: `srv-${input.name}` };
    (tables[who()] ??= []).push(row);
    return { ok: true, data: row };
  });
  api.getJobsSettings.mockImplementation(async () => ({ savedSearches: presets[who()] ?? [] }));
  api.removeJobsSavedSearches.mockImplementation(async (ids: ReadonlySet<string>) => {
    presets[who()] = (presets[who()] ?? []).filter((row) => !ids.has(row.id));
    return true;
  });
}

const names = (rows: Row[] | undefined) => (rows ?? []).map((row) => row.name).sort();

function everythingFails(): void {
  api.listApplications.mockResolvedValue({ applications: [] });
  api.createApplication.mockResolvedValue({ ok: false, error: 'offline' });
  api.createCoverLetter.mockRejectedValue(new Error('offline'));
  api.createAnswer.mockRejectedValue(new Error('offline'));
}

function everythingSaves(): void {
  api.listApplications.mockResolvedValue({ applications: [] });
  api.createApplication.mockImplementation(async (jobId: string, status: string) => ({
    ok: true,
    created: true,
    data: {
      id: `srv-${jobId}`,
      jobId,
      status,
      notes: '',
      resumeId: null,
      resumeVariantId: null,
      updatedAt: at,
    },
  }));
  api.listResumesResult.mockResolvedValue({ ok: true, data: [] });
  api.createResumeFromMapping.mockResolvedValue({ ok: true, resume: { id: 'cloud-draft-1' } });
  api.uploadResume.mockResolvedValue({ ok: true, resume: { id: 'cloud-resume-1' } });
  api.updateResume.mockResolvedValue({ id: 'cloud-resume-1' });
  api.createCoverLetter.mockResolvedValue({});
  api.createAnswer.mockResolvedValue({});
}

describe('Jobs guest data left behind by a sign-in pass', () => {
  beforeEach(() => {
    localStorage.clear();
    for (const fn of Object.values(api)) fn.mockReset();
    api.getJobsSettings.mockResolvedValue({ savedSearches: [] });
    api.removeJobsSavedSearches.mockResolvedValue(true);
    api.listSavedSearchSettings.mockResolvedValue({ savedSearches: [] });
    api.createSavedSearch.mockResolvedValue({ ok: false, status: 503, error: 'offline' });
  });

  it('stamps the records before the pass waits on the network, so a concurrent pass for another account leaves them alone', async () => {
    seedGuestDevice();
    const m = await loadModules();
    m.persistLocalSavedSearches([search('guest-1')]);
    let who = 'profile-a';
    const tables: Record<string, Row[]> = {};
    accountSearches(tables, {}, () => who);
    let releaseA!: (page: { applications: [] }) => void;
    api.listApplications.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseA = resolve;
      }),
    );
    api.createCoverLetter.mockReturnValue(new Promise(() => {}));
    const passA = m.migrateGuestData({ canResumes: false, userId: 'profile-a' });

    // Still waiting: the signed-out device already shows none of it.
    expect(m.listGuestApplicationsAsApi()).toEqual([]);
    expect(m.listGuestCoverLetters()).toEqual([]);
    expect(m.loadLocalSavedSearches()).toEqual([]);

    everythingSaves();
    api.createCoverLetter.mockResolvedValue({});
    who = 'profile-b';
    await m.migrateGuestData({ canResumes: true, userId: 'profile-b' });
    expect(api.createApplication).not.toHaveBeenCalled();
    expect(api.uploadResume).not.toHaveBeenCalled();
    expect(api.createResumeFromMapping).not.toHaveBeenCalled();
    expect(api.createCoverLetter).not.toHaveBeenCalled();
    expect(api.createAnswer).not.toHaveBeenCalled();
    expect(api.createSavedSearch).not.toHaveBeenCalled();
    expect(m.loadLocalSavedSearches('profile-a').map((s) => s.id)).toEqual(['guest-1']);
    who = 'profile-a';

    releaseA({ applications: [] });
    void passA;
    await vi.waitFor(() => expect(api.createApplication).toHaveBeenCalledWith('job-1', 'saved'));
    await vi.waitFor(() => expect(names(tables['profile-a'])).toEqual(['Search guest-1']));
    expect(tables['profile-b']).toBeUndefined();
  });

  it("keeps another account's résumé upload on record so its next pass does not upload a second copy", async () => {
    seedGuestDevice();
    const m = await loadModules();
    everythingSaves();
    api.getGuestResumeFile.mockResolvedValue(new File(['text'], 'cv.txt'));
    api.updateResume.mockResolvedValueOnce(null);
    await m.migrateGuestData({ canResumes: true, userId: 'profile-a' });
    expect(api.uploadResume).toHaveBeenCalledOnce();
    expect(m.listGuestResumes('profile-a').map((r) => r.id)).toEqual(['local-resume-1']);

    // The next guest adds a résumé and signs in as B, whose account lists only its own.
    m.createGuestResume({
      title: 'B résumé',
      originalFilename: 'b.txt',
      contentType: 'text/plain',
    });
    api.uploadResume.mockResolvedValueOnce({ ok: true, resume: { id: 'cloud-resume-b' } });
    await m.migrateGuestData({ canResumes: true, userId: 'profile-b' });
    expect(api.uploadResume).toHaveBeenCalledTimes(2);

    // A's retry updates the copy it uploaded before.
    api.listResumesResult.mockResolvedValue({ ok: true, data: [{ id: 'cloud-resume-1' }] });
    await m.migrateGuestData({ canResumes: true, userId: 'profile-a' });
    expect(api.uploadResume).toHaveBeenCalledTimes(2);
    expect(api.updateResume).toHaveBeenLastCalledWith('cloud-resume-1', expect.anything());
    expect(m.listGuestResumes('profile-a')).toEqual([]);
  });

  it('forgets the drafts and history of a résumé it moved into the account', async () => {
    seedGuestDevice();
    localStorage.setItem('jobs.resume.history.v1.local-resume-1', '[]');
    localStorage.setItem('jobs.resume.draft.v1.local-resume-1', '{}');
    const m = await loadModules();
    everythingSaves();

    await m.migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(m.listGuestResumes('profile-a')).toEqual([]);
    expect(localStorage.getItem('jobs.resume.history.v1.local-resume-1')).toBeNull();
    expect(localStorage.getItem('jobs.resume.draft.v1.local-resume-1')).toBeNull();
  });

  it("moves the guest's saved searches, and the account's old settings presets, into the saved searches it lists", async () => {
    seedGuestDevice();
    const m = await loadModules();
    everythingSaves();
    m.persistLocalSavedSearches([search('guest-1')]);
    let who = 'profile-a';
    const tables: Record<string, Row[]> = { 'profile-a': [{ id: 'a-1', name: 'Search a-1' }] };
    const presets: Record<string, Row[]> = { 'profile-a': [search('old-1')] };
    accountSearches(tables, presets, () => who);

    const forA = await m.migrateGuestData({ canResumes: true, userId: 'profile-a' });
    expect(forA.savedSearches).toBe(1);
    expect(names(tables['profile-a'])).toEqual(['Search a-1', 'Search guest-1', 'Search old-1']);
    expect(presets['profile-a']).toEqual([]);
    // Signed out again: the next guest sees no search of A's.
    expect(m.loadLocalSavedSearches()).toEqual([]);
    expect(m.loadLocalSavedSearches('profile-a')).toEqual([]);
    expect(m.getPendingGuestCounts().savedSearches).toBe(0);

    who = 'profile-b';
    await m.migrateGuestData({ canResumes: true, userId: 'profile-b' });
    expect(tables['profile-b']).toBeUndefined();
  });

  it('keeps a saved search whose create failed for its owner only, and moves it on their next pass', async () => {
    seedGuestDevice();
    const m = await loadModules();
    everythingSaves();
    m.persistLocalSavedSearches([search('guest-1')]);
    let who = 'profile-a';
    const tables: Record<string, Row[]> = {};
    accountSearches(tables, {}, () => who);
    api.createSavedSearch.mockResolvedValueOnce({ ok: false, status: 503, error: 'offline' });

    expect(
      (await m.migrateGuestData({ canResumes: true, userId: 'profile-a' })).savedSearches,
    ).toBe(0);
    expect(m.loadLocalSavedSearches()).toEqual([]);
    expect(m.loadLocalSavedSearches('profile-a').map((s) => s.id)).toEqual(['guest-1']);

    who = 'profile-b';
    await m.migrateGuestData({ canResumes: true, userId: 'profile-b' });
    expect(tables['profile-b']).toBeUndefined();

    who = 'profile-a';
    expect(
      (await m.migrateGuestData({ canResumes: true, userId: 'profile-a' })).savedSearches,
    ).toBe(1);
    expect(names(tables['profile-a'])).toEqual(['Search guest-1']);
    expect(m.loadLocalSavedSearches('profile-a')).toEqual([]);
  });

  it('is hidden from the next guest, never migrated into another account, and still migrated by its owner', async () => {
    seedGuestDevice();
    const m = await loadModules();

    everythingFails();
    await m.migrateGuestData({ canResumes: false, userId: 'profile-a' });

    // Signed out again: the next visitor sees none of it, and nothing is "waiting to sync".
    expect(m.listGuestApplicationsAsApi()).toEqual([]);
    expect(m.listGuestResumeSummaries()).toEqual([]);
    expect(m.getGuestResumeAsApi('local-resume-1')).toBeNull();
    expect(m.listGuestCoverLetters()).toEqual([]);
    expect(m.listGuestAnswers()).toEqual([]);
    expect(m.getPendingGuestCounts()).toMatchObject({
      applications: 0,
      resumes: 0,
      coverLetters: 0,
      answers: 0,
    });

    // Account B signs in on the same browser: none of A's work moves into it.
    for (const fn of Object.values(api)) fn.mockReset();
    everythingSaves();
    const forB = await m.migrateGuestData({ canResumes: true, userId: 'profile-b' });
    expect(api.createApplication).not.toHaveBeenCalled();
    expect(api.uploadResume).not.toHaveBeenCalled();
    expect(api.createResumeFromMapping).not.toHaveBeenCalled();
    expect(api.createCoverLetter).not.toHaveBeenCalled();
    expect(api.createAnswer).not.toHaveBeenCalled();
    expect(m.buildMigrationMessage(forB)).toBeNull();
    expect(m.listGuestApplications('profile-b')).toEqual([]);

    // A still sees its own leftovers.
    expect(m.listGuestApplications('profile-a').map((app) => app.id)).toEqual(['local-app-1']);
    expect(m.listGuestResumes('profile-a').map((resume) => resume.id)).toEqual(['local-resume-1']);
    expect(m.localResumeToApi(m.listGuestResumes('profile-a')[0]!).ownerProfileId).toBe(
      'profile-a',
    );
    expect(m.listGuestCoverLetters('profile-a')).toHaveLength(1);
    expect(m.listGuestAnswers('profile-a')).toHaveLength(1);

    // A's next pass moves them up.
    const forA = await m.migrateGuestData({ canResumes: true, userId: 'profile-a' });
    expect(api.createApplication).toHaveBeenCalledWith('job-1', 'saved');
    expect(api.createResumeFromMapping).toHaveBeenCalledOnce();
    expect(api.createCoverLetter).toHaveBeenCalledOnce();
    expect(api.createAnswer).toHaveBeenCalledOnce();
    expect(forA).toMatchObject({ applications: 1, resumes: 1, coverLetters: 1, answers: 1 });
    expect(m.listGuestApplications('profile-a')).toEqual([]);
    expect(m.listGuestResumes('profile-a')).toEqual([]);
    expect(m.listGuestCoverLetters('profile-a')).toEqual([]);
    expect(m.listGuestAnswers('profile-a')).toEqual([]);
  });

  it('stamps the leftovers even when the pass fails part-way', async () => {
    seedGuestDevice();
    const m = await loadModules();
    api.listApplications.mockRejectedValue(new Error('offline'));

    await expect(m.migrateGuestData({ canResumes: false, userId: 'profile-a' })).rejects.toThrow(
      'offline',
    );

    expect(m.listGuestApplicationsAsApi()).toEqual([]);
    expect(m.listGuestResumeSummaries()).toEqual([]);
    expect(m.listGuestApplications('profile-a')).toHaveLength(1);
  });

  it('gives the next guest a row of their own and migrates only that one into their account', async () => {
    seedGuestDevice();
    const m = await loadModules();
    everythingFails();
    await m.migrateGuestData({ canResumes: false, userId: 'profile-a' });

    // The next visitor saves the same job A left behind.
    const mine = m.createGuestApplicationByJobId('job-1', 'Backend Engineer', 'Acme');
    expect(mine.id).not.toBe('local-app-1');
    expect(m.listGuestApplicationsAsApi().map((app) => app.id)).toEqual([mine.id]);

    for (const fn of Object.values(api)) fn.mockReset();
    everythingSaves();
    await m.migrateGuestData({ canResumes: true, userId: 'profile-b' });

    expect(api.createApplication).toHaveBeenCalledOnce();
    expect(m.listGuestApplications('profile-b')).toEqual([]);
    expect(m.listGuestApplications('profile-a').map((app) => app.id)).toEqual(['local-app-1']);
  });
});
