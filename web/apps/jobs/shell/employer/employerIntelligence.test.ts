import { describe, expect, it } from 'vitest';
import type {
  ApplicantSummary,
  EmployerAnalytics,
  EmployerJobInput,
} from '@jobs/platform/api/employerApi';
import {
  assessJobQuality,
  buildAttentionItems,
  buildCandidatesCsv,
  stageDistribution,
} from './employerIntelligence';

const COMPLETE_JOB: EmployerJobInput = {
  title: 'Staff Product Engineer',
  department: 'Engineering',
  location: 'United States',
  workMode: 'remote',
  employmentType: 'full_time',
  seniority: 'Staff',
  industry: 'Software',
  companySize: '51–200 employees',
  salaryMin: 180_000,
  salaryMax: 220_000,
  salaryCurrency: 'USD',
  sponsorship: true,
  skills: ['TypeScript', 'React', 'System design'],
  benefits: ['Health coverage', 'Learning budget'],
  description:
    'You will own meaningful product outcomes from customer discovery through reliable delivery. You will partner with design and product, improve the systems around you, and help the team make pragmatic technical decisions that compound over time.',
  screeningQuestions: [{ question: 'What outcome are you proudest of?', required: true }],
  applicationRoute: 'internal',
  applicationEmail: '',
  applicationUrl: '',
};

const ANALYTICS: EmployerAnalytics = {
  activeJobs: 2,
  totalApplicants: 8,
  interviews: 2,
  offers: 1,
  hires: 0,
  stageCounts: { new: 2, screening: 3, interview: 2, offer: 1 },
};

describe('employer intelligence', () => {
  it('scores a complete job and identifies incomplete publishing context', () => {
    expect(assessJobQuality(COMPLETE_JOB)).toMatchObject({ score: 100, ready: true });

    const incomplete = assessJobQuality({
      ...COMPLETE_JOB,
      location: '',
    });
    expect(incomplete.ready).toBe(false);
    expect(incomplete.missing.map((item) => item.id)).toContain('location');
    expect(assessJobQuality({ ...COMPLETE_JOB, description: '' }).ready).toBe(false);
    expect(assessJobQuality({ ...COMPLETE_JOB, title: 'x' }).ready).toBe(false);
  });

  it('keeps a post with unfilled template blanks from publishing', () => {
    const unfinished = assessJobQuality({
      ...COMPLETE_JOB,
      description: `You will join [[Team]] at Northwind. ${COMPLETE_JOB.description}`,
    });
    expect(unfinished.ready).toBe(false);
    expect(unfinished.missing.map((item) => item.detail)).toEqual([
      'Add team. Look for the double brackets.',
    ]);
    expect(unfinished.score).toBe(100);
  });

  it('derives attention and stage shares from truthful current-state data', () => {
    const job = {
      ...COMPLETE_JOB,
      id: 'job-1',
      organizationId: 'org-1',
      version: 1,
      status: 'draft' as const,
    };
    expect(buildAttentionItems(ANALYTICS, [job]).map((item) => item.id)).toEqual([
      'new-applicants',
      'drafts',
    ]);
    expect(stageDistribution(ANALYTICS)).toEqual([
      { stage: 'new', count: 2, share: 25 },
      { stage: 'screening', count: 3, share: 38 },
      { stage: 'interview', count: 2, share: 25 },
      { stage: 'offer', count: 1, share: 13 },
      { stage: 'hired', count: 0, share: 0 },
    ]);
  });

  it('flags unassigned open applicants from the server count', () => {
    expect(
      buildAttentionItems({ ...ANALYTICS, unassigned: 3 }, []).map((item) => item.id),
    ).toContain('unassigned');
    expect(
      buildAttentionItems({ ...ANALYTICS, unassigned: 0 }, []).map((item) => item.id),
    ).not.toContain('unassigned');
  });

  it('exports candidates with spreadsheet-formula protection', () => {
    const applicant: ApplicantSummary = {
      id: 'candidate-1',
      jobId: 'job-1',
      jobTitle: 'Engineer',
      candidateName: '=IMPORTXML("bad")',
      candidateEmail: 'candidate@example.com',
      stage: 'screening',
      submittedAt: '2026-07-28T00:00:00Z',
    };
    const csv = buildCandidatesCsv([applicant]);
    expect(csv).toContain(`\"'=IMPORTXML(\"\"bad\"\")\"`);
    expect(csv).toContain('"candidate@example.com"');
  });
});
