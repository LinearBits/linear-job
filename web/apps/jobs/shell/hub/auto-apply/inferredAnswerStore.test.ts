import { afterEach, describe, expect, it } from 'vitest';
import type { ApplicantProfile } from '@jobs/lib/types/jobTypes';
import {
  clearCachedEnrichment,
  getCachedCandidateEnrichment,
  publishInferredAnswerIds,
} from './inferredAnswerStore';

afterEach(clearCachedEnrichment);

describe('candidate enrichment identity', () => {
  it('never supplies another account’s name or résumé metadata to a draft', () => {
    publishInferredAnswerIds({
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
    } as ApplicantProfile);
    expect(getCachedCandidateEnrichment('alice')?.fullName).toBe('Alice');
    expect(getCachedCandidateEnrichment('bob')).toBeNull();
    expect(getCachedCandidateEnrichment(null)).toBeNull();
    publishInferredAnswerIds(null);
    expect(getCachedCandidateEnrichment('alice')).toBeNull();
  });
});
