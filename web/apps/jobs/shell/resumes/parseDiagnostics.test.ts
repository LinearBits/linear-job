import { describe, expect, it } from 'vitest';
import type { ResumeMapping, ResumeParseDiagnostics } from './data/resumesApi';
import {
  confidencePercent,
  parseNotices,
  parseVerdictLine,
  unresolvedNoticeCount,
} from './parseDiagnostics';

function emptyMapping(): ResumeMapping {
  return {
    contact: { name: '', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  };
}

function diagnostics(
  overrides: Partial<ResumeParseDiagnostics['diagnostics']> = {},
  top: Partial<ResumeParseDiagnostics> = {},
): ResumeParseDiagnostics {
  return {
    parserId: 'layout-v1',
    parserName: 'Layout-Aware Resume Parser',
    parserKind: 'nlp',
    engine: 'python',
    producedAt: '2026-07-28T00:00:00Z',
    diagnostics: {
      confidence: 0.82,
      recognizedSections: ['contact', 'experience'],
      missingFields: [],
      warnings: [],
      metrics: {},
      ...overrides,
    },
    ...top,
  };
}

describe('confidencePercent', () => {
  it('rounds and clamps out-of-range values', () => {
    expect(confidencePercent(0.826)).toBe(83);
    expect(confidencePercent(1.4)).toBe(100);
    expect(confidencePercent(-0.2)).toBe(0);
  });
});

describe('parseNotices', () => {
  it('returns nothing when there are no diagnostics', () => {
    expect(parseNotices(undefined, emptyMapping())).toEqual([]);
  });

  it('lists lines the reader could not place, until the résumé holds them', () => {
    const found = diagnostics({ unplaced: ['Open to relocation', 'Volunteer firefighter'] });
    const notices = parseNotices(found, { ...emptyMapping(), summary: 'Open to relocation.' });
    expect(notices.map(({ text, resolved }) => [text, resolved])).toEqual([
      ['Not in any section: “Open to relocation”', true],
      ['Not in any section: “Volunteer firefighter”', false],
    ]);
  });

  it('describes missing fields in human terms and points at the editor field', () => {
    const notices = parseNotices(diagnostics({ missingFields: ['phone'] }), emptyMapping());

    expect(notices).toHaveLength(1);
    expect(notices[0]!.text).toContain('phone number');
    expect(notices[0]!.fieldPath).toBe('contact.phone');
    expect(notices[0]!.resolved).toBe(false);
  });

  // Diagnostics are a snapshot from parse time. Nagging about a field the user
  // has since filled is the single most common way this kind of panel goes bad.
  it('marks a notice resolved once the résumé actually has that field', () => {
    const mapping = emptyMapping();
    mapping.contact.phone = '+1 555 0100';

    const notices = parseNotices(diagnostics({ missingFields: ['phone', 'summary'] }), mapping);

    expect(notices.find((n) => n.id === 'missing:phone')?.resolved).toBe(true);
    expect(notices.find((n) => n.id === 'missing:summary')?.resolved).toBe(false);
    expect(unresolvedNoticeCount(notices)).toBe(1);
  });

  it('detects list sections as filled', () => {
    const mapping = emptyMapping();
    mapping.experience = [
      { company: 'Northstar', role: 'Engineer', start: '2022', end: '', bullets: [] },
    ];

    const notices = parseNotices(diagnostics({ missingFields: ['experience'] }), mapping);
    expect(notices[0]!.resolved).toBe(true);
  });

  it('does not resolve a list section from a blank placeholder row', () => {
    const mapping = emptyMapping();
    mapping.skills = [{ name: '  ', category: '', tags: [], weight: 1 }];

    const notices = parseNotices(diagnostics({ missingFields: ['skills'] }), mapping);
    expect(notices[0]!.resolved).toBe(false);
  });

  // A warning describes the parse run itself, so no amount of editing "fixes"
  // it and it must never be auto-dimmed.
  it('keeps warnings unresolved and without a fix target', () => {
    const notices = parseNotices(diagnostics({ warnings: ['Dates could not be parsed'] }), {
      ...emptyMapping(),
      summary: 'anything',
    });

    expect(notices[0]!.kind).toBe('warning');
    expect(notices[0]!.resolved).toBe(false);
    expect(notices[0]!.fieldPath).toBeUndefined();
  });
});

describe('parseVerdictLine', () => {
  it('summarizes pages, sections, and confidence', () => {
    const line = parseVerdictLine(
      diagnostics(
        { recognizedSections: ['contact', 'skills', 'experience'] },
        {
          extraction: { source: 'python', metrics: { pageCount: 2 } },
        },
      ),
    );
    expect(line).toBe('Read 2 pages · 3 sections found · 82% confidence');
  });

  it('omits page count when the extractor did not report one', () => {
    expect(parseVerdictLine(diagnostics())).toBe('2 sections found · 82% confidence');
  });

  it('singularizes a one-page document', () => {
    const line = parseVerdictLine(
      diagnostics(
        { recognizedSections: ['contact'] },
        {
          extraction: { source: 'python', metrics: { pageCount: 1 } },
        },
      ),
    );
    expect(line).toContain('Read 1 page ·');
    expect(line).toContain('1 section found');
  });

  it('is empty without diagnostics', () => {
    expect(parseVerdictLine(undefined)).toBe('');
  });
});
