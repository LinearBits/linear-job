/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { LocalApplication, LocalResume } from '@jobs/store/guestPersistence/types';

const mockListApplications = vi.fn();
const mockCreateApplication = vi.fn();
const mockCreateManual = vi.fn();
const mockUpdateApplication = vi.fn();
const mockListGuestApplications = vi.fn();
const mockDeleteGuestApplication = vi.fn();
const mockUploadResume = vi.fn();
const mockGetResumeAiRoute = vi.fn();
const mockCreateResumeFromMapping = vi.fn();
const mockUpdateResume = vi.fn();
const mockListResumesResult = vi.fn();
const mockListGuestResumes = vi.fn();
const mockGetGuestResume = vi.fn();
const mockDeleteGuestResume = vi.fn();
const mockGetGuestResumeFile = vi.fn();
const mockDeleteGuestResumeFile = vi.fn();

vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  listApplicationsStrict: (...args: unknown[]) => mockListApplications(...args),
  createApplication: (...args: unknown[]) => mockCreateApplication(...args),
  updateApplication: (...args: unknown[]) => mockUpdateApplication(...args),
}));

vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  getResumeAiRoute: () => mockGetResumeAiRoute(),
  createResumeFromMapping: (...args: unknown[]) => mockCreateResumeFromMapping(...args),
  uploadResume: (...args: unknown[]) => mockUploadResume(...args),
  updateResume: (...args: unknown[]) => mockUpdateResume(...args),
  listResumesResult: (...args: unknown[]) => mockListResumesResult(...args),
}));

vi.mock('@jobs/shell/pipeline/applications/manualApplicationsApi', () => ({
  createManualApplication: (...args: unknown[]) => mockCreateManual(...args),
}));

const mockUpsertByUrl = vi.fn();
vi.mock('@jobs/shell/pipeline/applications/applicationsByUrlApi', () => ({
  upsertApplicationByUrl: (...args: unknown[]) => mockUpsertByUrl(...args),
}));

const mockCreateAnswer = vi.fn();
const mockCreateCoverLetter = vi.fn();
const mockListGuestAnswers = vi.fn((): unknown[] => []);
const mockListGuestCoverLetters = vi.fn((): unknown[] => []);
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  createAnswer: (...args: unknown[]) => mockCreateAnswer(...args),
  createCoverLetter: (...args: unknown[]) => mockCreateCoverLetter(...args),
}));

// Never let the real saved-searches migration run — it would call the API.
vi.mock('@jobs/shell/hub/shared/savedSearchesSync', () => ({
  migrateSavedSearchesToAccount: vi.fn().mockResolvedValue(0),
}));

vi.mock('@jobs/store/guestPersistence/applicationsStore', () => ({
  listGuestApplications: (...args: unknown[]) => mockListGuestApplications(...args),
  deleteGuestApplication: (...args: unknown[]) => mockDeleteGuestApplication(...args),
  claimGuestApplications: vi.fn(),
  clearGuestApplications: vi.fn(),
}));

vi.mock('@jobs/store/guestPersistence/resumesStore', () => ({
  clearGuestResumes: vi.fn(),
  claimGuestResumes: vi.fn(),
  listGuestResumeIdsOnDevice: () => [],
  deleteGuestResume: (...args: unknown[]) => mockDeleteGuestResume(...args),
  getGuestResume: (...args: unknown[]) => mockGetGuestResume(...args),
  listGuestResumes: (...args: unknown[]) => mockListGuestResumes(...args),
}));

vi.mock('@jobs/store/guestPersistence/resumeFiles', () => ({
  deleteGuestResumeFile: (...args: unknown[]) => mockDeleteGuestResumeFile(...args),
  getGuestResumeFile: (...args: unknown[]) => mockGetGuestResumeFile(...args),
}));

vi.mock('@jobs/store/guestPersistence/coverLettersStore', () => ({
  clearGuestCoverLetters: vi.fn(),
  claimGuestCoverLetters: vi.fn(),
  deleteGuestCoverLetter: vi.fn(),
  listGuestCoverLetters: () => mockListGuestCoverLetters(),
}));

vi.mock('@jobs/store/guestPersistence/answersStore', () => ({
  clearGuestAnswers: vi.fn(),
  claimGuestAnswers: vi.fn(),
  deleteGuestAnswer: vi.fn(),
  listGuestAnswers: () => mockListGuestAnswers(),
}));

import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { buildMigrationMessage, migrateGuestData } from './migrateGuestData';

function guestApp(
  id: string,
  jobId: string,
  overrides: Partial<LocalApplication> = {},
): LocalApplication {
  return {
    id,
    jobId,
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Backend Engineer',
    jobCompany: 'Acme',
    appliedAt: null,
    createdAt: '2026-07-08T00:00:00Z',
    updatedAt: '2026-07-08T00:00:00Z',
    ...overrides,
  };
}

function serverApp(jobId: string): Application {
  return {
    id: `srv-${jobId}`,
    jobId,
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Backend Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: null,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
  } as unknown as Application;
}

function guestResume(id: string): LocalResume {
  return {
    id,
    title: `Resume ${id}`,
    originalFilename: `${id}.txt`,
    contentType: 'text/plain',
    mapping: {
      contact: { name: '', email: '', phone: '', location: '', links: [] },
      summary: `Summary ${id}`,
      skills: [],
      experience: [],
      projects: [],
      education: [],
      certifications: [],
    },
    isPublic: false,
    createdAt: '2026-07-21T00:00:00.000Z',
    updatedAt: '2026-07-21T00:00:00.000Z',
  };
}

beforeEach(() => {
  localStorage.clear();
  mockListGuestResumes.mockReturnValue([]);
  mockDeleteGuestResume.mockReturnValue(true);
  mockGetGuestResume.mockReturnValue(null);
  mockGetGuestResumeFile.mockResolvedValue(null);
  mockDeleteGuestResumeFile.mockResolvedValue(true);
  mockGetResumeAiRoute.mockResolvedValue({ ok: true, data: { available: true, source: 'byok' } });
  mockUpdateResume.mockResolvedValue({ id: 'server-resume' });
  mockListGuestApplications.mockReturnValue([]);
});

describe('migrateGuestData — application dedupe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateApplication.mockResolvedValue({ ok: true, data: serverApp('x') });
    mockCreateApplication.mockImplementation(async (jobId: string) => ({
      ok: true,
      data: serverApp(jobId),
    }));
  });

  it('skips guest applications whose jobId is already saved server-side', async () => {
    mockListGuestApplications.mockReturnValue([guestApp('g1', 'j1'), guestApp('g2', 'j2')]);
    // j1 already exists on the account; only j2 is new.
    mockListApplications.mockResolvedValue({
      applications: [serverApp('j1')],
      total: 1,
      limit: 100,
      offset: 0,
    });

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    // Only the genuinely-new job is created — no duplicate for j1.
    expect(mockCreateApplication).toHaveBeenCalledTimes(1);
    expect(mockCreateApplication).toHaveBeenCalledWith('j2', 'saved');
    expect(result.applications).toBe(1);

    // Both locals are cleared: g2 migrated, g1 dropped as an already-present duplicate.
    expect(mockDeleteGuestApplication).toHaveBeenCalledWith('g1');
    expect(mockDeleteGuestApplication).toHaveBeenCalledWith('g2');
  });

  it('retains a guest row after a failed patch and merges it into the existing catalog record on retry', async () => {
    const guest = guestApp('g1', 'j1', { status: 'applied', notes: 'Recruiter' });
    const created = { ...serverApp('j1'), status: 'applied' as const };
    const latest = {
      ...created,
      status: 'interviewing' as const,
      notes: 'Recruiter called',
      updatedAt: '2026-07-22T00:00:00Z',
    };
    mockListGuestApplications.mockReturnValue([guest]);
    mockListApplications
      .mockResolvedValueOnce({ applications: [], total: 0, limit: 100, offset: 0 })
      .mockResolvedValueOnce({ applications: [latest], total: 1, limit: 100, offset: 0 });
    mockCreateApplication.mockResolvedValueOnce({ ok: true, data: created, created: true });
    mockUpdateApplication.mockResolvedValueOnce({ ok: false, status: 409, error: 'changed' });

    expect(await migrateGuestData({ canResumes: false, userId: 'profile-a' })).toMatchObject({
      applications: 0,
      failedApplications: 1,
    });
    expect(mockDeleteGuestApplication).not.toHaveBeenCalled();
    expect(mockUpdateApplication).toHaveBeenNthCalledWith(1, created.id, {
      notes: 'Recruiter',
      expectedUpdatedAt: created.updatedAt,
    });

    expect(await migrateGuestData({ canResumes: false, userId: 'profile-a' })).toMatchObject({
      applications: 1,
      failedApplications: 0,
    });
    expect(mockCreateApplication).toHaveBeenCalledTimes(1);
    expect(mockUpdateApplication).toHaveBeenNthCalledWith(2, latest.id, {
      notes: 'Recruiter called\n\nRecruiter',
      expectedUpdatedAt: latest.updatedAt,
    });
    expect(mockDeleteGuestApplication).toHaveBeenCalledExactlyOnceWith('g1');
  });

  it('creates every guest application when the account has none', async () => {
    mockListGuestApplications.mockReturnValue([guestApp('g1', 'j1'), guestApp('g2', 'j2')]);
    mockListApplications.mockResolvedValue({
      applications: [],
      total: 0,
      limit: 100,
      offset: 0,
    });

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(mockCreateApplication).toHaveBeenCalledTimes(2);
    expect(result.applications).toBe(2);
  });

  it('walks every server page before deduping so re-POSTs cannot reset pipeline status', async () => {
    // j120 lives on the second page — a single-page read would miss it and the
    // re-POST would overwrite its pipeline status (e.g. interviewing -> saved).
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'j120'),
      guestApp('g2', 'brand-new'),
    ]);
    const firstPage = Array.from({ length: 100 }, (_, i) => serverApp(`j${i}`));
    const secondPage = Array.from({ length: 50 }, (_, i) => serverApp(`j${100 + i}`));
    mockListApplications.mockImplementation(async (opts: { limit: number; offset: number }) => {
      const offset = opts?.offset ?? 0;
      const applications = offset === 0 ? firstPage : offset === 100 ? secondPage : [];
      return { applications, total: 150, limit: 100, offset };
    });

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(mockListApplications).toHaveBeenCalledWith({ limit: 100, offset: 0 });
    expect(mockListApplications).toHaveBeenCalledWith({ limit: 100, offset: 100 });
    // The short second page ends the walk — no probe past the data.
    expect(mockListApplications).toHaveBeenCalledTimes(2);
    expect(mockCreateApplication).toHaveBeenCalledTimes(1);
    expect(mockCreateApplication).toHaveBeenCalledWith('brand-new', 'saved');
    expect(result.applications).toBe(1);
    // Both locals clear: one migrated, one already present server-side.
    expect(mockDeleteGuestApplication).toHaveBeenCalledWith('g1');
    expect(mockDeleteGuestApplication).toHaveBeenCalledWith('g2');
  });
});

describe('migrateGuestData — retained resumes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListGuestApplications.mockReturnValue([]);
    mockDeleteGuestResume.mockReturnValue(true);
    mockDeleteGuestResumeFile.mockResolvedValue(true);
  });

  it('reports cloud quota failures and the exact number retained on device', async () => {
    const local = ['g1', 'g2', 'g3', 'g4'].map(guestResume);
    mockListGuestResumes.mockReturnValue(local);
    mockGetGuestResumeFile.mockResolvedValue(
      new File(['resume'], 'resume.txt', { type: 'text/plain' }),
    );
    mockUploadResume
      .mockResolvedValueOnce({ ok: true, resume: { id: 'cloud-1' } })
      .mockResolvedValueOnce({ ok: true, resume: { id: 'cloud-2' } })
      .mockResolvedValueOnce({ ok: false, error: 'resume_limit_reached' })
      .mockResolvedValueOnce({ ok: false, error: 'resume_limit_reached' });

    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(result.resumes).toBe(2);
    expect(result.failedResumes).toBe(2);
    expect(result.retainedResumes).toBe(2);
    expect(mockDeleteGuestResume).toHaveBeenCalledTimes(2);
    expect(buildMigrationMessage(result)).toContain(
      '2 résumés need attention; 2 résumés remain safely on this device.',
    );
  });

  it('retains metadata and reports failure when local raw-byte cleanup fails', async () => {
    mockListGuestResumes.mockReturnValue([guestResume('g1')]);
    mockGetGuestResumeFile.mockResolvedValue(
      new File(['resume'], 'resume.txt', { type: 'text/plain' }),
    );
    mockUploadResume.mockResolvedValue({ ok: true, resume: { id: 'server-1' } });
    mockDeleteGuestResumeFile.mockResolvedValue(false);

    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(result.resumes).toBe(1);
    expect(result.failedResumes).toBe(1);
    expect(result.retainedResumes).toBe(1);
    expect(mockDeleteGuestResume).not.toHaveBeenCalled();
  });

  it('retains a guest source file locally if the account has no key', async () => {
    const local = guestResume('g1');
    mockListGuestResumes.mockReturnValue([local]);
    mockGetGuestResumeFile.mockResolvedValue(new File(['text'], 'cv.txt'));
    mockGetResumeAiRoute.mockResolvedValue({
      ok: true,
      data: { available: false, source: 'none' },
    });
    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });
    expect(result.retainedResumes).toBe(1);
    expect(mockUploadResume).not.toHaveBeenCalled();
    expect(mockDeleteGuestResume).not.toHaveBeenCalled();
    expect(mockDeleteGuestResumeFile).not.toHaveBeenCalled();
  });

  it('saves a manual guest draft without uploading a file', async () => {
    const local = guestResume('g1');
    local.originalFilename = 'Senior Engineer.pdf';
    local.mapping.skills = [{ name: 'Go', category: 'backend', tags: ['go'], weight: 1 }];
    mockListGuestResumes.mockReturnValue([local]);
    mockGetGuestResume.mockReturnValue(local);
    mockGetGuestResumeFile.mockResolvedValue(null);
    mockCreateResumeFromMapping.mockResolvedValue({ ok: true, resume: { id: 'server-1' } });

    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(mockUploadResume).not.toHaveBeenCalled();
    expect(mockUpdateResume).not.toHaveBeenCalled();
    expect(mockCreateResumeFromMapping).toHaveBeenCalledWith({
      title: local.title,
      mapping: local.mapping,
      isPublic: false,
    });
    expect(mockDeleteGuestResume).toHaveBeenCalledWith('g1');
    expect(result).toMatchObject({ resumes: 1, failedResumes: 0, retainedResumes: 0 });
  });

  it('retains local metadata and source bytes when the exact mapping write fails', async () => {
    const local = guestResume('g1');
    mockListGuestResumes.mockReturnValue([local]);
    mockGetGuestResume.mockReturnValue(local);
    mockGetGuestResumeFile.mockResolvedValue(
      new File(['resume'], 'resume.txt', { type: 'text/plain' }),
    );
    mockUploadResume.mockResolvedValue({ ok: true, resume: { id: 'server-1' } });
    mockUpdateResume.mockResolvedValue(null);

    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(mockDeleteGuestResumeFile).not.toHaveBeenCalled();
    expect(mockDeleteGuestResume).not.toHaveBeenCalled();
    expect(result).toMatchObject({ resumes: 0, failedResumes: 1, retainedResumes: 1 });
  });

  it('does not delete a guest resume changed while its cloud copy was being created', async () => {
    const local = guestResume('g1');
    const edited = {
      ...local,
      mapping: { ...local.mapping, summary: 'Edited during migration' },
      updatedAt: '2026-07-21T00:01:00.000Z',
    };
    mockListGuestResumes.mockReturnValue([local]);
    mockGetGuestResume.mockReturnValue(edited);
    mockGetGuestResumeFile.mockResolvedValue(
      new File(['resume'], 'resume.txt', { type: 'text/plain' }),
    );
    mockUploadResume.mockResolvedValue({ ok: true, resume: { id: 'server-1' } });

    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(mockDeleteGuestResumeFile).not.toHaveBeenCalled();
    expect(mockDeleteGuestResume).not.toHaveBeenCalled();
    expect(result).toMatchObject({ resumes: 1, failedResumes: 1, retainedResumes: 1 });
  });

  it('preserves metadata changed while source-byte cleanup is in flight', async () => {
    const local = guestResume('g1');
    const edited = {
      ...local,
      mapping: { ...local.mapping, summary: 'Edited during cleanup' },
      updatedAt: '2026-07-21T00:01:00.000Z',
    };
    mockListGuestResumes.mockReturnValue([local]);
    mockGetGuestResume.mockReturnValueOnce(local).mockReturnValue(edited);
    mockGetGuestResumeFile.mockResolvedValue(
      new File(['resume'], 'resume.txt', { type: 'text/plain' }),
    );
    mockUploadResume.mockResolvedValue({ ok: true, resume: { id: 'server-1' } });
    mockDeleteGuestResumeFile.mockResolvedValue(true);

    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(mockDeleteGuestResumeFile).toHaveBeenCalledWith('g1');
    expect(mockDeleteGuestResume).not.toHaveBeenCalled();
    expect(result).toMatchObject({ resumes: 1, failedResumes: 1, retainedResumes: 1 });
  });

  it('updates the copy it already uploaded when a retry follows a failed mapping write', async () => {
    const local = guestResume('g1');
    mockListGuestResumes.mockReturnValue([local]);
    mockGetGuestResume.mockReturnValue(local);
    mockGetGuestResumeFile.mockResolvedValue(new File(['text'], 'cv.txt'));
    mockUploadResume.mockResolvedValue({ ok: true, resume: { id: 'server-1' } });
    mockUpdateResume.mockResolvedValueOnce(null).mockResolvedValue({ id: 'server-1' });
    mockListResumesResult.mockResolvedValue({ ok: true, data: [{ id: 'server-1' }] });

    expect(await migrateGuestData({ canResumes: true, userId: 'profile-a' })).toMatchObject({
      failedResumes: 1,
    });
    expect(await migrateGuestData({ canResumes: true, userId: 'profile-a' })).toMatchObject({
      resumes: 1,
      failedResumes: 0,
      retainedResumes: 0,
    });

    expect(mockUploadResume).toHaveBeenCalledTimes(1);
    expect(mockUpdateResume).toHaveBeenNthCalledWith(2, 'server-1', expect.anything());
    expect(mockDeleteGuestResume).toHaveBeenCalledWith('g1');
  });

  it('uploads again when the account no longer has the earlier copy', async () => {
    const local = guestResume('g1');
    mockListGuestResumes.mockReturnValue([local]);
    mockGetGuestResume.mockReturnValue(local);
    mockGetGuestResumeFile.mockResolvedValue(new File(['text'], 'cv.txt'));
    mockUploadResume
      .mockResolvedValueOnce({ ok: true, resume: { id: 'server-1' } })
      .mockResolvedValueOnce({ ok: true, resume: { id: 'server-2' } });
    mockUpdateResume.mockResolvedValueOnce(null).mockResolvedValue({ id: 'server-2' });
    mockListResumesResult.mockResolvedValue({ ok: true, data: [] });

    await migrateGuestData({ canResumes: true, userId: 'profile-a' });
    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(mockUploadResume).toHaveBeenCalledTimes(2);
    expect(mockUpdateResume).toHaveBeenLastCalledWith('server-2', expect.anything());
    expect(result).toMatchObject({ resumes: 1, failedResumes: 0 });
  });

  it('reports resumes retained because the account cannot cloud-save them', async () => {
    mockListGuestResumes.mockReturnValue([guestResume('g1'), guestResume('g2')]);

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(result.failedResumes).toBe(0);
    expect(result.retainedResumes).toBe(2);
    expect(buildMigrationMessage(result)).toBe(
      'Your 2 résumés stay on this device until your plan includes résumé storage.',
    );
  });

  it('rewrites the hub active-resume pointer from a guest id to the cloud id', async () => {
    const localId = 'local-03355958-e0b1-4202-9d0d-3d1894d88a71';
    const local = guestResume(localId);
    mockListGuestResumes.mockReturnValue([local]);
    mockGetGuestResume.mockReturnValue(local);
    mockGetGuestResumeFile.mockResolvedValue(null);
    mockCreateResumeFromMapping.mockResolvedValue({ ok: true, resume: { id: 'server-resume-1' } });
    localStorage.setItem(STORAGE_KEYS.HUB_ACTIVE_RESUME, JSON.stringify(localId));

    await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.HUB_ACTIVE_RESUME) ?? 'null')).toBe(
      'server-resume-1',
    );
  });

  it('never patches a cloud application with a guest local resume id', async () => {
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', {
        resumeId: 'local-03355958-e0b1-4202-9d0d-3d1894d88a71',
        notes: 'keep me',
      }),
    ]);
    mockListApplications.mockResolvedValue({
      applications: [],
      total: 0,
      limit: 100,
      offset: 0,
    });
    mockListGuestResumes.mockReturnValue([]);
    mockCreateApplication.mockResolvedValue({
      ok: true,
      data: serverApp('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'),
    });
    mockUpdateApplication.mockResolvedValue({
      ok: true,
      data: serverApp('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'),
    });

    await migrateGuestData({ canResumes: true, userId: 'profile-a' });

    expect(mockUpdateApplication).toHaveBeenCalledWith('srv-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', {
      notes: 'keep me',
      expectedUpdatedAt: serverApp('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee').updatedAt,
    });
  });
});

describe('migrateGuestData — local job ids', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListGuestResumes.mockReturnValue([]);
    mockListGuestApplications.mockReturnValue([]);
  });

  it('keeps guest applications tied to demo local-* job ids on the device', async () => {
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'local-stripe-backend', { resumeId: 'local-resume-1' }),
    ]);
    mockListApplications.mockResolvedValue({
      applications: [],
      total: 0,
      limit: 100,
      offset: 0,
    });

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(mockCreateApplication).not.toHaveBeenCalled();
    expect(mockDeleteGuestApplication).not.toHaveBeenCalled();
    expect(result.applications).toBe(0);
  });

  it('moves a manually captured role with no posting URL without uploading demo rows', async () => {
    const app = guestApp('g1', 'local-job-1', {
      manualEntry: true,
      capturedLocation: 'Denver',
      status: 'saved',
      notes: 'Flexible schedule',
    });
    mockListGuestApplications.mockReturnValue([app, guestApp('demo', 'local-demo-1')]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
    mockCreateManual.mockResolvedValue({
      ok: true,
      data: { ...serverApp('manual'), status: 'saved', notes: app.notes },
    });
    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });
    expect(mockCreateManual).toHaveBeenCalledTimes(1);
    expect(mockCreateManual).toHaveBeenCalledWith({
      company: app.jobCompany,
      title: app.jobTitle,
      status: 'saved',
      notes: app.notes,
      location: 'Denver',
    });
    expect(mockDeleteGuestApplication).toHaveBeenCalledWith('g1');
    expect(mockDeleteGuestApplication).not.toHaveBeenCalledWith('demo');
    expect(result.applications).toBe(1);
  });

  it('joins a typed-in guest role to the one already saved in the account', async () => {
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'local-job-1', { manualEntry: true, status: 'saved', notes: '' }),
    ]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
    mockCreateManual.mockResolvedValue({
      ok: false,
      status: 409,
      error: 'this job is already in your pipeline',
      tracked: {
        application: { ...serverApp('saved-1'), status: 'applied' },
        canAddSeparately: true,
      },
    });
    await migrateGuestData({ canResumes: false, userId: 'profile-a' });
    expect(mockDeleteGuestApplication).toHaveBeenCalledWith('g1');
    // The account's stage is further along and stays.
    expect(mockUpdateApplication).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'saved' }),
    );
  });

  it.each([
    ['closed in the account', 'rejected', 'applied'],
    ['given up on earlier', 'withdrawn', 'saved'],
  ] as const)('keeps a typed-in role apart from one %s', async (_, tracked, status) => {
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'local-job-1', { manualEntry: true, status, notes: '' }),
    ]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
    mockCreateManual
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        error: 'this job is already in your pipeline',
        tracked: {
          application: { ...serverApp('old'), status: tracked },
          canAddSeparately: true,
        },
      })
      .mockResolvedValueOnce({ ok: true, data: { ...serverApp('new'), status } });
    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });
    expect(mockCreateManual).toHaveBeenLastCalledWith(expect.objectContaining({ separate: true }));
    expect(mockUpdateApplication).not.toHaveBeenCalled();
    expect(mockDeleteGuestApplication).toHaveBeenCalledWith('g1');
    expect(result.applications).toBe(1);
  });

  it('keeps two openings typed on this device with the same title and company', async () => {
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'local-job-1', { manualEntry: true, status: 'saved', notes: '' }),
      guestApp('g2', 'local-job-2', { manualEntry: true, status: 'saved', notes: '' }),
    ]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
    const first = { ...serverApp('first'), status: 'saved' as const };
    mockCreateManual
      .mockResolvedValueOnce({ ok: true, data: first })
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        error: 'this job is already in your pipeline',
        tracked: { application: first, canAddSeparately: true },
      })
      .mockResolvedValueOnce({ ok: true, data: { ...serverApp('second'), status: 'saved' } });
    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });
    expect(mockCreateManual).toHaveBeenCalledTimes(3);
    expect(result.applications).toBe(2);
  });

  it('saves a link captured from another site by its URL and drops the local copy', async () => {
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'local-job-1', {
        sourceUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        status: 'interviewing',
        notes: 'Recruiter: Sam',
      }),
    ]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
    mockUpsertByUrl.mockResolvedValue({
      ok: true,
      data: { ...serverApp('ext'), status: 'applied' },
    });

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(mockUpsertByUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://boards.greenhouse.io/acme/jobs/1',
        status: 'applied',
      }),
    );
    expect(mockUpdateApplication).toHaveBeenCalledWith('srv-ext', {
      status: 'interviewing',
      notes: 'Recruiter: Sam',
      expectedUpdatedAt: serverApp('ext').updatedAt,
    });
    expect(mockDeleteGuestApplication).toHaveBeenCalledWith('g1');
    expect(result.applications).toBe(1);
    expect(result.failedApplications).toBe(0);
  });

  it('never takes an account’s existing link back a stage or overwrites its notes', async () => {
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'local-job-1', {
        sourceUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        status: 'saved',
        notes: 'Guest note',
      }),
      guestApp('g2', 'local-job-2', {
        sourceUrl: 'https://jobs.lever.co/acme/2',
        status: 'offer',
        notes: 'Same note',
      }),
    ]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
    mockUpsertByUrl
      .mockResolvedValueOnce({
        ok: true,
        created: false,
        data: { ...serverApp('ext1'), status: 'interviewing', notes: 'Recruiter: Sam' },
      })
      .mockResolvedValueOnce({
        ok: true,
        created: false,
        data: { ...serverApp('ext2'), status: 'applied', notes: 'Same note' },
      });

    await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(mockUpdateApplication).toHaveBeenCalledWith('srv-ext1', {
      notes: 'Recruiter: Sam\n\nGuest note',
      expectedUpdatedAt: serverApp('ext1').updatedAt,
    });
    expect(mockUpdateApplication).toHaveBeenCalledWith('srv-ext2', {
      status: 'offer',
      expectedUpdatedAt: serverApp('ext2').updatedAt,
    });
    expect(mockUpdateApplication).toHaveBeenCalledTimes(2);
  });

  it('keeps a captured link on the device and asks for a retry when saving fails', async () => {
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'local-job-1', { sourceUrl: 'https://jobs.lever.co/acme/1' }),
    ]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
    mockUpsertByUrl.mockResolvedValue({ ok: false, error: 'offline' });

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(mockDeleteGuestApplication).not.toHaveBeenCalled();
    expect(result.failedApplications).toBe(1);
  });

  it('retains a captured link if confirming its patch fails and dedupes the notes on retry', async () => {
    const app = { ...serverApp('ext1'), notes: 'Guest note' };
    mockListGuestApplications.mockReturnValue([
      guestApp('g1', 'local-job-1', {
        sourceUrl: 'https://jobs.lever.co/acme/1',
        notes: app.notes,
      }),
    ]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
    mockUpsertByUrl
      .mockResolvedValueOnce({ ok: true, created: true, data: serverApp('ext1') })
      .mockResolvedValueOnce({ ok: true, created: false, data: app });
    mockUpdateApplication.mockResolvedValueOnce({ ok: false, status: 0, error: 'offline' });

    expect(await migrateGuestData({ canResumes: false, userId: 'profile-a' })).toMatchObject({
      failedApplications: 1,
    });
    expect(mockDeleteGuestApplication).not.toHaveBeenCalled();
    expect(mockUpdateApplication).toHaveBeenCalledTimes(1);

    expect(await migrateGuestData({ canResumes: false, userId: 'profile-a' })).toMatchObject({
      failedApplications: 0,
    });
    expect(mockUpdateApplication).toHaveBeenCalledTimes(1);
    expect(mockDeleteGuestApplication).toHaveBeenCalledExactlyOnceWith('g1');
  });
});

describe('migrateGuestData — library text limits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListGuestResumes.mockReturnValue([]);
    mockListGuestApplications.mockReturnValue([]);
    mockListApplications.mockResolvedValue({ applications: [], total: 0, limit: 100, offset: 0 });
  });

  it('cuts a guest answer or letter past the server limit so it migrates once', async () => {
    mockListGuestAnswers.mockReturnValue([
      {
        id: 'local-a1',
        category: 'general',
        question: 'Why us?',
        answer: 'é'.repeat(2500),
        isDefault: false,
      },
    ]);
    mockListGuestCoverLetters.mockReturnValue([
      { id: 'local-c1', title: 'Letter', body: 'x'.repeat(25000), tone: 'professional' },
    ]);
    mockCreateAnswer.mockResolvedValue({ id: 'a1' });
    mockCreateCoverLetter.mockResolvedValue({ id: 'c1' });

    await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    const sentAnswer = mockCreateAnswer.mock.calls[0]![0] as { answer: string; question: string };
    expect(Array.from(sentAnswer.answer)).toHaveLength(2000);
    expect(sentAnswer.question).toBe('Why us?');
    const sentLetter = mockCreateCoverLetter.mock.calls[0]![0] as { body: string };
    expect(sentLetter.body).toHaveLength(20000);
  });

  it('reports cover letters and answers that could not be saved', async () => {
    mockListGuestAnswers.mockReturnValue([
      { id: 'local-a1', category: 'general', question: 'Why us?', answer: 'Fit', isDefault: false },
    ]);
    mockListGuestCoverLetters.mockReturnValue([
      { id: 'local-c1', title: 'Letter', body: 'Hello', tone: 'professional' },
      { id: 'local-c2', title: 'Letter 2', body: 'Hi', tone: 'professional' },
    ]);
    mockCreateAnswer.mockRejectedValue(new Error('Create failed'));
    mockCreateCoverLetter
      .mockResolvedValueOnce({ id: 'c1' })
      .mockRejectedValueOnce(new Error('Create failed'));

    const result = await migrateGuestData({ canResumes: false, userId: 'profile-a' });

    expect(result).toMatchObject({
      coverLetters: 1,
      failedCoverLetters: 1,
      answers: 0,
      failedAnswers: 1,
    });
    expect(buildMigrationMessage(result)).toBe(
      'Saved 1 cover letter to your account. 1 cover letter couldn’t be saved yet and stays on this device. 1 answer couldn’t be saved yet and stays on this device.',
    );
  });

  it('preserves richer server-parsed mapping after uploading an unparsed guest file', async () => {
    const sparseGuest = guestResume('g1');
    sparseGuest.mapping.summary = '';
    sparseGuest.mapping.contact.email = '';
    mockListGuestResumes.mockReturnValue([sparseGuest]);
    mockGetGuestResume.mockReturnValue(sparseGuest);
    mockGetGuestResumeFile.mockResolvedValue(
      new File(['pdf'], 'cv.pdf', { type: 'application/pdf' }),
    );
    mockUploadResume.mockResolvedValue({
      ok: true,
      resume: {
        id: 'cloud-1',
        parseStatus: 'ready',
        mapping: {
          ...sparseGuest.mapping,
          summary: 'Staff backend engineer extracted by server parser',
          skills: [{ name: 'Go', category: 'backend', tags: ['go'], weight: 1 }],
        },
      },
    });
    mockUpdateResume.mockResolvedValue({ id: 'cloud-1' });
    mockDeleteGuestResumeFile.mockResolvedValue(true);

    const result = await migrateGuestData({ canResumes: true, userId: 'profile-a' });
    expect(result.resumes).toBe(1);
    expect(mockUpdateResume).toHaveBeenCalledWith('cloud-1', {
      title: sparseGuest.title,
      isPublic: sparseGuest.isPublic,
    });
  });
});
