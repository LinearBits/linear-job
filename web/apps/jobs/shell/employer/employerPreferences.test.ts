/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import {
  loadCandidateViews,
  saveCandidateViews,
  type CandidateSavedView,
} from './employerPreferences';

const VIEW: CandidateSavedView = {
  id: 'view-1',
  name: 'Priority screening',
  query: 'platform',
  jobId: 'job-1',
  stage: 'screening',
  assigneeId: 'profile-1',
};

describe('employer candidate views', () => {
  beforeEach(() => localStorage.clear());

  it('persists organization-scoped views', () => {
    saveCandidateViews('org-1', [VIEW]);
    expect(loadCandidateViews('org-1')).toEqual([VIEW]);
    expect(loadCandidateViews('org-2')).toEqual([]);
  });

  it('drops malformed and excessive stored views', () => {
    localStorage.setItem(
      STORAGE_KEYS.EMPLOYER_CANDIDATE_VIEWS('org-1'),
      JSON.stringify([
        { nope: true },
        ...Array.from({ length: 14 }, (_, index) => ({
          ...VIEW,
          id: `view-${index}`,
          name: `View ${index}`,
        })),
      ]),
    );
    expect(loadCandidateViews('org-1')).toHaveLength(12);
  });
});
