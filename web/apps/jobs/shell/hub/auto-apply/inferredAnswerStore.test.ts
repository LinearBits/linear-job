import { afterEach, describe, expect, it } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import type { ApplicantProfile } from '@jobs/lib/types/jobTypes';
import {
  clearCachedEnrichment,
  getCachedCandidateEnrichment,
  publishInferredAnswerIds,
} from './inferredAnswerStore';

const runtime = createTestRuntime();

afterEach(() => clearCachedEnrichment(runtime));

describe('candidate enrichment identity', () => {
  it('never supplies another account’s name or résumé metadata to a draft', () => {
    publishInferredAnswerIds(
      {
        profileId: 'alice',
        email: '',
        phone: '',
        address: '',
        workAuthorized: null,
        needsSponsorship: null,
        willingToRelocate: null,
        salaryExpectation: '',
        linkedinUrl: '',
        githubUrl: '',
        portfolioUrl: '',
        gender: '',
        veteranStatus: '',
        disabilityStatus: '',
        createdAt: '',
        updatedAt: '',
        fullName: 'Alice',
        location: 'Chicago',
        extra: { resumeEnrichment: { currentCompany: 'Private employer' } },
      } as ApplicantProfile,
      runtime,
    );
    expect(getCachedCandidateEnrichment('alice', runtime)?.fullName).toBe('Alice');
    expect(getCachedCandidateEnrichment('bob', runtime)).toBeNull();
    expect(getCachedCandidateEnrichment(null, runtime)).toBeNull();
    publishInferredAnswerIds(null, runtime);
    expect(getCachedCandidateEnrichment('alice', runtime)).toBeNull();
  });
});
