/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import {
  clearGuestResumes,
  createGuestResume,
  getGuestResumeAsApi,
  listGuestResumes,
  listGuestResumeSummaries,
} from './resumesStore';

describe('guest resume quota', () => {
  beforeEach(() => clearGuestResumes());

  it('stores at most four source resumes on device', () => {
    for (let index = 0; index < MAX_SOURCE_RESUMES; index += 1) {
      createGuestResume({
        title: `Resume ${index + 1}`,
        originalFilename: `resume-${index + 1}.txt`,
        contentType: 'text/plain',
      });
    }

    expect(listGuestResumes()).toHaveLength(MAX_SOURCE_RESUMES);
    expect(() =>
      createGuestResume({
        title: 'Resume 5',
        originalFilename: 'resume-5.txt',
        contentType: 'text/plain',
      }),
    ).toThrow('resume_limit_reached');
    expect(listGuestResumes()).toHaveLength(MAX_SOURCE_RESUMES);
  });

  it('round-trips parse provenance into API and summary views', () => {
    const diagnostics = {
      parserId: 'layout-v1',
      parserName: 'Layout-aware',
      parserKind: 'nlp',
      engine: 'python',
      diagnostics: {
        confidence: 0.86,
        recognizedSections: ['skills', 'experience'],
        missingFields: ['phone'],
        warnings: [],
        metrics: { sectionCount: 2 },
      },
      extraction: {
        source: 'python',
        formatId: 'pdf',
        sizeBytes: 2048,
        truncated: false,
        warnings: [],
        metrics: { pageCount: 2 },
      },
      producedAt: '2026-07-21T00:00:00.000Z',
    };
    const stored = createGuestResume({
      title: 'Parsed resume',
      originalFilename: 'resume.pdf',
      contentType: 'application/pdf',
      parseStatus: 'needs_review',
      parseMode: 'python',
      parseError: 'Confirm the phone number.',
      parseDiagnostics: diagnostics,
    });

    expect(getGuestResumeAsApi(stored.id)).toMatchObject({
      parseStatus: 'needs_review',
      parseMode: 'python',
      parseError: 'Confirm the phone number.',
      parseDiagnostics: diagnostics,
    });
    expect(listGuestResumeSummaries()[0]).toMatchObject({
      parseStatus: 'needs_review',
      parseMode: 'python',
      parseError: 'Confirm the phone number.',
      parseConfidence: 0.86,
    });
  });

  it('round-trips parser fields that are not part of the legacy mapping', () => {
    const mapping = {
      contact: { name: 'Ada', email: '', phone: '', location: '', links: [] },
      summary: '',
      skills: [],
      experience: [
        {
          company: 'Analytical Engines',
          role: 'Engineer',
          location: 'Chicago, IL',
          start: '2022',
          end: '',
          current: true,
          bullets: [],
        },
      ],
      projects: [
        { name: 'Compiler Lab', link: 'https://example.com/compiler', tags: [], bullets: [] },
      ],
      education: [
        {
          school: 'University of London',
          degree: 'BSc Mathematics',
          location: 'London, UK',
          start: '2016',
          end: '2020',
          details: '',
        },
      ],
      certifications: [],
    };
    const stored = createGuestResume({
      title: 'Full fidelity',
      originalFilename: 'resume.txt',
      contentType: 'text/plain',
      mapping,
    });

    expect(getGuestResumeAsApi(stored.id)?.mapping).toEqual(mapping);
  });
});
