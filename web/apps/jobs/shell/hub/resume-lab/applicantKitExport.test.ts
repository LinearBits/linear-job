import { describe, expect, it } from 'vitest';
import {
  assembleApplicantKit,
  buildApplicantKitJson,
  buildApplicantKitMarkdown,
} from './applicantKitExport';
import type { Answer, ApplicantProfile, CoverLetter } from '@jobs/lib/types/jobTypes';

const profile: ApplicantProfile = {
  profileId: 'p1',
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '',
  location: 'London',
  address: '',
  workAuthorized: true,
  needsSponsorship: false,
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
};

const answers: Answer[] = [
  {
    id: 'a1',
    category: 'general',
    question: 'Why this role?',
    answer: 'I love compilers.',
    isDefault: true,
    createdAt: '',
    updatedAt: '',
  },
];

const coverLetters: CoverLetter[] = [
  {
    id: 'c1',
    title: 'Acme — Engineer',
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    body: 'Dear hiring manager…',
    tone: 'professional',
    source: 'manual',
    createdAt: '',
    updatedAt: '',
  },
];

describe('applicantKitExport', () => {
  it('builds markdown with profile, answers, and letters', () => {
    const kit = assembleApplicantKit({ profile, answers, coverLetters });
    const md = buildApplicantKitMarkdown(kit);
    expect(md).toContain('# Applicant kit');
    expect(md).toContain('Ada Lovelace');
    expect(md).toContain('Why this role?');
    expect(md).toContain('Dear hiring manager');
  });

  it('builds valid JSON', () => {
    const kit = assembleApplicantKit({ profile, answers, coverLetters });
    const parsed = JSON.parse(buildApplicantKitJson(kit));
    expect(parsed.profile.fullName).toBe('Ada Lovelace');
    expect(parsed.answers).toHaveLength(1);
    expect(parsed.coverLetters).toHaveLength(1);
  });
});
