import { describe, expect, it } from 'vitest';
import { parseResume } from '../engine';
import { applicantHandoff, applicantNotes, displayName, resumeLinkOptions } from './applicant';
import { createDraft, createResume } from './editorDraft';
import { SAMPLE_RESUME } from './resumeUtils';

const resume = parseResume(SAMPLE_RESUME, 'unified-v1').resume;

describe('applicant from a parsed résumé', () => {
  it('hands Recruitment the name, email, notes and links', () => {
    expect(applicantHandoff(resume, 'maya.pdf')).toEqual({
      candidateName: 'Maya Chen',
      candidateEmail: 'maya.chen@example.com',
      notes: applicantNotes(resume),
      resumeLinks: resumeLinkOptions(resume),
      source: 'maya.pdf',
    });
  });

  it('writes a recruiter digest of the résumé as notes', () => {
    const notes = applicantNotes(resume);
    expect(notes).toContain('Senior Product Engineer');
    expect(notes).toContain('Phone: +1 512-555-0148 · Location: Austin, TX');
    expect(notes).toContain('- Senior Product Engineer, Northstar Labs (2021-03 — Present)');
    expect(notes).toContain('- B.S. Computer Science, University of Texas at Austin (2017)');
    expect(notes).toMatch(/^Skills: TypeScript, React/m);
  });

  it('offers the résumé’s own web links and title-cases shouted names only', () => {
    expect(resumeLinkOptions(resume)).toEqual([
      'https://linkedin.com/in/mayachen',
      'https://mayachen.dev/',
      'https://github.com/mayachen/otel-explorer',
    ]);
    expect(displayName('MAYA CHEN')).toBe('Maya Chen');
    expect(displayName("SEÁN O'NEIL-PARK")).toBe("Seán O'Neil-Park");
    expect(displayName('danah boyd')).toBe('danah boyd');
  });
});

describe('correction draft', () => {
  it('round-trips a résumé and normalizes list lines only on save', () => {
    const draft = createDraft(resume);
    expect(createResume(draft)).toEqual({
      ...resume,
      awards: resume.awards ?? [],
      publications: resume.publications ?? [],
    });
    const edited = createResume({ ...draft, skills: ' Go \n\n Rust\n', name: 'Maya C.' });
    expect(edited.skills).toEqual(['Go', 'Rust']);
    expect(edited.name).toBe('Maya C.');
    expect(resume.skills).not.toEqual(['Go', 'Rust']);
  });
});
