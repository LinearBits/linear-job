/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { requestAccountCleanup, resetAccountCleanupGateForTests } from '@/hooks/accountCleanupGate';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import {
  loadLocalSavedSearches,
  persistLocalSavedSearches,
} from '@jobs/store/guestPersistence/savedSearchesLocal';
import { writeSessionDraft } from '@jobs/lib/persistence/sessionDraft';
import { draftKey, readDraft, writeDraft } from '@jobs/shell/pipeline/inbox/mailDrafts';
import { getUndoSeconds, setUndoSeconds } from '@jobs/shell/pipeline/inbox/mailOutbox';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import {
  addSnapshot,
  listSnapshots,
  readDraft as readResumeDraft,
  writeDraft as writeResumeDraft,
} from '@jobs/shell/resumes/history/resumeHistory';
import { readTargetJob, writeTargetJob } from '@jobs/shell/resumes/studio/targetJob';
import { getActiveRole, setActiveRole } from '@jobs/shell/roles/activeRole';
import { readStudioPrefs, updateStudioPrefs } from '@jobs/shell/studio/studioStore';
import { setHubActiveResume } from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';

/** Writes through each Jobs module so a renamed key fails here, not silently in the sweep. */
const mapping = {} as ResumeMapping;
const target = {
  role: 'Staff engineer',
  company: 'Acme',
  description: 'Go and Postgres',
  focus: '',
  updatedAt: '2026-11-26T00:00:00Z',
};

function writeResumeRecords(resumeId: string): void {
  writeResumeDraft(resumeId, { savedAt: '', baseUpdatedAt: '', title: 'Draft', mapping });
  addSnapshot(resumeId, { kind: 'manual', title: 'Mine', mapping });
  writeTargetJob(resumeId, target);
  // SkillInterviewPrep's practised skills (its writer is private to the component).
  localStorage.setItem(`jobs.resume.skillprep.practised.v1.${resumeId}`, '["sql"]');
}

describe('Jobs data on sign-out', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetAccountCleanupGateForTests();
  });

  it("removes the account's Jobs data and keeps device settings and guest résumé records", () => {
    const mailKey = draftKey('mail', 'thread-1');
    writeDraft(mailKey, 'Thanks for the offer, I would like to');
    writeResumeRecords('cloud-resume-1');
    writeResumeRecords('local-guest-resume');
    setActiveRole({ id: 'role-1', name: 'Backend roles' });
    setHubActiveResume('cloud-resume-1');
    persistLocalSavedSearches([{ id: 's1', name: 'Remote Go', filter: { q: 'go' } }]);
    updateStudioPrefs((prev) => ({ ...prev, scratchpad: 'Call Acme recruiter' }));
    writeSessionDraft(STORAGE_KEYS.EMPLOYER_JOB_DRAFT('org-1'), true, { title: 'Unposted' });
    writeSessionDraft(STORAGE_KEYS.EMPLOYER_SETTINGS_DRAFT('org-1'), true, { name: 'Acme' });
    setUndoSeconds(10);

    requestAccountCleanup({ accountId: 'profile-1' });

    expect(readDraft(mailKey)).toBe('');
    expect(readResumeDraft('cloud-resume-1')).toBeNull();
    expect(listSnapshots('cloud-resume-1')).toEqual([]);
    expect(readTargetJob('cloud-resume-1')).toBeNull();
    expect(localStorage.getItem('jobs.resume.skillprep.practised.v1.cloud-resume-1')).toBeNull();
    expect(getActiveRole()).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.HUB_ACTIVE_RESUME)).toBeNull();
    expect(loadLocalSavedSearches()).toEqual([]);
    expect(readStudioPrefs().scratchpad).toBe('');
    expect(sessionStorage.getItem(STORAGE_KEYS.EMPLOYER_JOB_DRAFT('org-1'))).toBeNull();
    expect(sessionStorage.getItem(STORAGE_KEYS.EMPLOYER_SETTINGS_DRAFT('org-1'))).toBeNull();

    // A guest résumé stays on the device after sign-out, and so do its records.
    expect(readResumeDraft('local-guest-resume')?.title).toBe('Draft');
    expect(listSnapshots('local-guest-resume')).toHaveLength(1);
    expect(readTargetJob('local-guest-resume')?.company).toBe('Acme');
    expect(localStorage.getItem('jobs.resume.skillprep.practised.v1.local-guest-resume')).toBe(
      '["sql"]',
    );
    expect(getUndoSeconds()).toBe(10);
  });
});
