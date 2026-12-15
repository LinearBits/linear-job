import { describe, expect, it } from 'vitest';
import type { ResumeSummary } from '../data/resumesApi';
import {
  displayResumeTitle,
  resumeLabel,
  learnerParseNote,
  parseStatusLabel,
  parseStatusTone,
} from './resumeSummary';

function summary(overrides: Partial<ResumeSummary> = {}): ResumeSummary {
  return {
    id: 'resume-1',
    title: 'Resume',
    originalFilename: 'resume.pdf',
    isPublic: false,
    updatedAt: '2026-07-21T00:00:00.000Z',
    ...overrides,
  };
}

describe('parseStatusLabel', () => {
  it('never names a parsing engine', () => {
    for (const parseMode of ['ai', 'basic', 'python', 'hybrid'] as const) {
      expect(parseStatusLabel(summary({ parseMode }))).not.toMatch(/python|spacy|parser/i);
    }
  });

  it('never treats semantic readiness as proof of an AI parse', () => {
    expect(parseStatusLabel(summary({ parseMode: 'basic', semanticReady: true }))).toBe(
      'Basic draft',
    );
    expect(parseStatusLabel(summary({ semanticReady: true }))).toBe('Ready');
  });

  it('labels only explicit AI provenance as AI structured', () => {
    expect(parseStatusLabel(summary({ parseMode: 'ai' }))).toBe('AI structured');
    expect(parseStatusLabel(summary({ parseMode: 'hybrid' }))).toBe('AI structured');
    expect(parseStatusLabel(summary({ parseMode: 'python' }))).toBe('Ready');
  });

  it('keeps active and failed status labels ahead of provenance', () => {
    expect(parseStatusLabel(summary({ parseStatus: 'processing', parseMode: 'ai' }))).toBe(
      'Reading file…',
    );
    expect(parseStatusLabel(summary({ parseStatus: 'needs_review', parseMode: 'python' }))).toBe(
      'Needs review',
    );
    expect(parseStatusLabel(summary({ parseStatus: 'failed', parseMode: 'ai' }))).toBe(
      'Couldn’t read file',
    );
  });
});

describe('parseStatusTone', () => {
  it('flags anything still asking for attention', () => {
    expect(parseStatusTone(summary({ parseStatus: 'failed' }))).toBe('bad');
    expect(parseStatusTone(summary({ parseStatus: 'needs_review' }))).toBe('warn');
    expect(parseStatusTone(summary({ parseStatus: 'processing' }))).toBe('warn');
    expect(parseStatusTone(summary({ parseStatus: 'ready' }))).toBe('neutral');
  });
});

describe('displayResumeTitle', () => {
  it('turns a file-derived title into words', () => {
    expect(displayResumeTitle('Jane_Doe_FreeWheel_Resume_AI.pdf')).toBe(
      'Jane Doe FreeWheel Resume AI',
    );
    expect(displayResumeTitle('cv.DOCX')).toBe('cv');
  });

  it('leaves a hand-typed title alone', () => {
    expect(displayResumeTitle('Backend résumé (my copy)')).toBe('Backend résumé (my copy)');
  });
});

describe('learnerParseNote', () => {
  it('passes through reasons about the file itself', () => {
    expect(
      learnerParseNote({ parseStatus: 'failed', parseError: 'This PDF is password-protected.' }),
    ).toBe('This PDF is password-protected.');
  });

  it('never names the parsing machinery', () => {
    const draft = learnerParseNote({
      parseStatus: 'needs_review',
      parseError:
        'The source is safe, but the Python parser could not finish. A basic draft is ready.',
    });
    expect(draft).toBe('Basic draft ready — open it to check the fields.');
    const failed = learnerParseNote({
      parseStatus: 'failed',
      parseError: 'The Python parser service is offline.',
    });
    expect(failed).not.toMatch(/python|parser|service/i);
  });

  it('is empty when there is nothing to say', () => {
    expect(learnerParseNote({ parseStatus: 'ready', parseError: '  ' })).toBeNull();
  });
});

describe('resumeLabel', () => {
  it('never uses a placeholder as the selection label', () => {
    for (const originalFilename of ['seed.txt', 'resume.txt', ' SEED.TXT ', '']) {
      expect(resumeLabel({ title: ' ', originalFilename })).toBe('Untitled résumé');
      expect(resumeLabel({ title: ' My résumé ', originalFilename })).toBe('My résumé');
    }
    expect(resumeLabel({ title: '', originalFilename: 'designer.pdf' })).toBe('designer.pdf');
  });
});
