/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { GUEST_RESUME_FILES_DB } from '@jobs/store/guestPersistence/resumeFiles';

const blob = (items: unknown[]) => JSON.stringify({ schemaVersion: 1, items });
const at = '2026-12-01T00:00:00Z';
const mapping = {
  contact: { name: '', email: '', phone: '', location: '', links: [] },
  summary: '',
  skills: [],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
};

function resume(id: string, ownerProfileId?: string) {
  return {
    id,
    title: id,
    originalFilename: `${id}.txt`,
    contentType: 'text/plain',
    mapping,
    isPublic: false,
    createdAt: at,
    updatedAt: at,
    ...(ownerProfileId ? { ownerProfileId } : {}),
  };
}

function application(id: string, ownerProfileId?: string) {
  return {
    id,
    jobId: `job-${id}`,
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    appliedAt: null,
    createdAt: at,
    updatedAt: at,
    ...(ownerProfileId ? { ownerProfileId } : {}),
  };
}

/** An IndexedDB whose deleteDatabase answers with `outcome`. */
function stubIndexedDb(outcome: 'success' | 'blocked') {
  const deleteDatabase = vi.fn(() => {
    const request: { onsuccess?: () => void; onerror?: () => void; onblocked?: () => void } = {};
    queueMicrotask(() => (outcome === 'success' ? request.onsuccess?.() : request.onblocked?.()));
    return request;
  });
  vi.stubGlobal('indexedDB', { deleteDatabase });
  return deleteDatabase;
}

async function loadModules() {
  vi.resetModules();
  const [clear, applications, resumes, letters, answers, searches, history, target, hub] =
    await Promise.all([
      import('./clearJobsDeviceData'),
      import('@jobs/store/guestPersistence/applicationsStore'),
      import('@jobs/store/guestPersistence/resumesStore'),
      import('@jobs/store/guestPersistence/coverLettersStore'),
      import('@jobs/store/guestPersistence/answersStore'),
      import('@jobs/store/guestPersistence/savedSearchesLocal'),
      import('@jobs/shell/resumes/history/resumeHistory'),
      import('@jobs/shell/resumes/studio/targetJob'),
      import('@jobs/shell/hub/resume-lab/hubActiveResumeStore'),
    ]);
  return { ...clear, applications, resumes, letters, answers, searches, history, target, hub };
}

describe('Clear Jobs data on this device', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("wipes every guest store, another account's leftovers included, and the résumé file database", async () => {
    localStorage.setItem(
      STORAGE_KEYS.GUEST_APPLICATIONS,
      blob([application('local-a'), application('local-b', 'profile-a')]),
    );
    localStorage.setItem(
      STORAGE_KEYS.GUEST_RESUMES,
      blob([resume('local-r1'), resume('local-r2', 'profile-a')]),
    );
    localStorage.setItem(
      STORAGE_KEYS.GUEST_COVER_LETTERS,
      blob([
        {
          id: 'local-l',
          jobId: null,
          title: 'L',
          jobTitle: '',
          jobCompany: '',
          body: 'x',
          tone: 'warm',
          createdAt: at,
          updatedAt: at,
          ownerProfileId: 'profile-a',
        },
      ]),
    );
    localStorage.setItem(
      STORAGE_KEYS.GUEST_ANSWERS,
      blob([
        {
          id: 'local-q',
          category: 'general',
          question: 'Q',
          answer: 'A',
          isDefault: false,
          createdAt: at,
          updatedAt: at,
        },
      ]),
    );
    localStorage.setItem(
      STORAGE_KEYS.HUB_SAVED_SEARCHES,
      blob([{ id: 's1', name: 'Remote Go', filter: { q: 'go' } }]),
    );
    localStorage.setItem(STORAGE_KEYS.GUEST_RESUME_UPLOADS, JSON.stringify({ 'local-r2': 'c1' }));
    localStorage.setItem(STORAGE_KEYS.GUEST_SYNC_REMINDER_DISMISSED, JSON.stringify('1:1:0:0:0'));
    localStorage.setItem('jobs.resume.skillprep.practised.v1.local-r2', '["sql"]');
    const deleteDatabase = stubIndexedDb('success');
    const m = await loadModules();
    m.history.writeDraft('local-r2', { savedAt: '', baseUpdatedAt: '', title: 'Draft', mapping });
    m.target.writeTargetJob('local-r2', {
      role: 'Staff engineer',
      company: 'Acme',
      description: 'Go',
      focus: '',
      updatedAt: at,
    });
    m.hub.setHubActiveResume('local-r1');

    await expect(m.clearJobsDeviceData()).resolves.toEqual({ filesCleared: true });

    for (const viewer of [undefined, 'profile-a']) {
      expect(m.applications.listGuestApplications(viewer)).toEqual([]);
      expect(m.resumes.listGuestResumes(viewer)).toEqual([]);
      expect(m.letters.listGuestCoverLetters(viewer)).toEqual([]);
      expect(m.answers.listGuestAnswers(viewer)).toEqual([]);
    }
    expect(m.resumes.listGuestResumeIdsOnDevice()).toEqual([]);
    expect(m.searches.loadLocalSavedSearches()).toEqual([]);
    expect(localStorage.getItem(STORAGE_KEYS.GUEST_RESUME_UPLOADS)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.GUEST_SYNC_REMINDER_DISMISSED)).toBeNull();
    expect(localStorage.getItem('jobs.resume.skillprep.practised.v1.local-r2')).toBeNull();
    expect(m.history.readDraft('local-r2')).toBeNull();
    expect(m.target.readTargetJob('local-r2')).toBeNull();
    expect(m.hub.getHubActiveResume()).toBeNull();
    expect(deleteDatabase).toHaveBeenCalledWith(GUEST_RESUME_FILES_DB);
    expect(GUEST_RESUME_FILES_DB).toBe('linear-pad-guest-resumes');
  });

  it("sweeps the signed-out visitor's other records and keeps every account's own", async () => {
    stubIndexedDb('success');
    const guestKeys = [
      'jobs.resume.history.v1.local-gone',
      'jobs.resume.draft.v1.local-gone',
      'jobs.resume.target.v1.local-gone',
      'linearbits:jobs:offer-compare:v1',
      'jobs.interviewPrepPad.v1',
      'jobs.roleNote.v2.guest.job-1',
      'linearbits:jobs:ui-prefs:v1',
    ];
    const accountKeys = [
      'jobs.resume.history.v1.cloud-resume-1',
      'linearbits:jobs:offer-compare:v1:account:profile-a',
      'jobs.interviewPrepPad.v1:account:profile-a',
      'jobs.roleNote.v2.profile-a.job-1',
      'linearbits:jobs:ui-prefs:v1:account:profile-a',
    ];
    for (const key of [...guestKeys, ...accountKeys]) localStorage.setItem(key, '{}');
    const m = await loadModules();

    await m.clearJobsDeviceData();

    expect(guestKeys.filter((key) => localStorage.getItem(key) !== null)).toEqual([]);
    expect(accountKeys.filter((key) => localStorage.getItem(key) === null)).toEqual([]);
  });

  it("clears accounts' notes already saved to the account and keeps ones still waiting", async () => {
    stubIndexedDb('success');
    const synced = 'f4000000-0000-4000-8000-0000000000a1';
    const waiting = 'f4000000-0000-4000-8000-0000000000b2';
    localStorage.setItem(`jobs.roleNote.v2.profile-a.${synced}`, 'On the account');
    localStorage.setItem(`jobs.roleNote.v2.profile-a.${waiting}`, 'Not saved yet');
    localStorage.setItem('jobs.interviewPrepPad.v1:account:profile-a', '{"pitchNotes":"Saved"}');
    localStorage.setItem('jobs.interviewPrepPad.v1:account:profile-b', '{"pitchNotes":"Waiting"}');
    localStorage.setItem(
      'jobs.deviceNotes.sync.v1:profile-a',
      JSON.stringify({
        [`role:${synced}`]: 'synced',
        [`role:${waiting}`]: 'pending',
        pad: 'synced',
      }),
    );
    localStorage.setItem('jobs.deviceNotes.sync.v1:profile-b', JSON.stringify({ pad: 'merge' }));
    const m = await loadModules();

    await m.clearJobsDeviceData();

    expect(localStorage.getItem(`jobs.roleNote.v2.profile-a.${synced}`)).toBeNull();
    expect(localStorage.getItem('jobs.interviewPrepPad.v1:account:profile-a')).toBeNull();
    expect(localStorage.getItem(`jobs.roleNote.v2.profile-a.${waiting}`)).toBe('Not saved yet');
    expect(localStorage.getItem('jobs.interviewPrepPad.v1:account:profile-b')).toContain('Waiting');
    expect(JSON.parse(localStorage.getItem('jobs.deviceNotes.sync.v1:profile-a') ?? '{}')).toEqual({
      [`role:${waiting}`]: 'pending',
    });
  });

  it('keeps an account résumé picked in the hub', async () => {
    stubIndexedDb('success');
    const m = await loadModules();
    m.hub.setHubActiveResume('cloud-resume-1');

    await m.clearJobsDeviceData();

    expect(m.hub.getHubActiveResume()).toBe('cloud-resume-1');
  });

  it('says so when another tab still holds the résumé files', async () => {
    stubIndexedDb('blocked');
    const m = await loadModules();

    await expect(m.clearJobsDeviceData()).resolves.toEqual({ filesCleared: false });
  });
});
