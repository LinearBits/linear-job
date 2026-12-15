import { describe, expect, it } from 'vitest';
import type { Resume, ResumeMapping, ResumeSourceLayout } from '../data/resumesApi';
import {
  buildImportSteps,
  describeSourceStyle,
  hasDesignSource,
  mappingCounts,
} from './sourceReport';

const mapping: ResumeMapping = {
  contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: '', location: '', links: [] },
  summary: 'Engineer.',
  skills: [{ name: 'Go', category: '', tags: [], weight: 1 }],
  experience: [
    {
      company: 'Analytical Engines',
      role: 'Engineer',
      start: '2020',
      end: '',
      bullets: [{ text: 'Built it.' }, { text: 'Shipped it.' }],
    } as ResumeMapping['experience'][number],
  ],
  projects: [],
  education: [],
  certifications: [],
  templateId: 'original',
};

const resume: Resume = {
  id: 'r1',
  ownerProfileId: 'me',
  title: 'Ada',
  originalFilename: 'ada.pdf',
  contentType: 'application/pdf',
  mapping,
  isPublic: false,
  fileSizeBytes: 120_000,
  parseStatus: 'ready',
  chunkCount: 6,
  createdAt: '2026-11-15T00:00:00Z',
  updatedAt: '2026-11-15T00:00:00Z',
};

const layout: ResumeSourceLayout = {
  format: 'pdf',
  pageCount: 1,
  pages: [
    {
      width: 612,
      height: 792,
      lines: [
        {
          text: 'Ada Lovelace',
          x: 54,
          y: 50,
          w: 140,
          size: 22,
          font: 'Garamond',
          family: 'serif',
          role: 'name',
          section: 'header',
        },
        {
          text: 'EXPERIENCE',
          x: 54,
          y: 120,
          w: 80,
          size: 12,
          font: 'Garamond',
          family: 'serif',
          role: 'heading',
          section: 'experience',
        },
      ],
    },
  ],
  fonts: [
    { name: 'Garamond', family: 'serif', share: 1, roles: ['name', 'heading'], sizes: [22, 12] },
  ],
  colors: [],
  sections: [{ title: 'EXPERIENCE', id: 'experience', page: 0, line: 1, lines: 7 }],
  style: {
    bodyFont: 'Garamond',
    bodyFamily: 'serif',
    bodySize: 11,
    headingSize: 12,
    headingCase: 'upper',
    headingRule: true,
    dateAlign: 'right',
    bulletGlyph: '•',
    marginInches: 0.75,
  },
  presentation: null,
  templateId: 'original',
  notes: ['Your file uses Garamond; we use it when your device has it.'],
};

describe('describeSourceStyle', () => {
  it('says the measured design in a few plain phrases', () => {
    expect(describeSourceStyle(layout.style)).toEqual([
      'Garamond 11 pt text',
      '12 pt bold capitals headings',
      'rules under headings',
      'dates on the right',
      '“•” bullets',
      '0.75″ margins',
    ]);
  });
});

describe('buildImportSteps', () => {
  it('tells the import in seven steps without naming an engine', () => {
    const steps = buildImportSteps({ resume, mapping, layout, layoutState: 'ready' });
    expect(steps.map((step) => step.id)).toEqual([
      'file',
      'text',
      'layout',
      'sections',
      'fields',
      'index',
      'design',
    ]);
    expect(steps[0]!.summary).toBe('PDF · 117 KB · 1 page');
    expect(steps[2]!.state).toBe('done');
    expect(steps[2]!.summary).toContain('Garamond 11 pt text');
    expect(steps[3]!.details).toEqual(['“EXPERIENCE” → Experience (7 lines)']);
    expect(steps[4]!.summary).toBe('1 role · 2 bullets · 1 skill');
    expect(steps[5]!.summary).toMatch(/^6 passages indexed/);
    expect(steps[6]!.summary).toMatch(/original look/);
    expect(JSON.stringify(steps)).not.toMatch(/python|spacy|openai/i);
  });

  it('shows the read in progress and a plain-text upload with nothing to measure', () => {
    const processing = buildImportSteps({
      resume: {
        ...resume,
        parseStatus: 'processing',
        originalFilename: 'cv.txt',
        contentType: 'text/plain',
      },
      mapping: { ...mapping, templateId: undefined },
      layout: null,
      layoutState: 'none',
    });
    expect(processing.find((step) => step.id === 'fields')!.state).toBe('active');
    expect(processing.find((step) => step.id === 'layout')).toMatchObject({
      state: 'skip',
      summary: 'This format carries no page design to keep.',
    });
  });

  it('nudges back to the original look after a template switch', () => {
    const steps = buildImportSteps({
      resume,
      mapping: { ...mapping, templateId: 'modern' },
      layout,
      layoutState: 'ready',
    });
    expect(steps.at(-1)).toMatchObject({ state: 'warn' });
  });
});

describe('helpers', () => {
  it('knows which uploads carry a design', () => {
    expect(hasDesignSource({ contentType: 'application/pdf', originalFilename: 'a.pdf' })).toBe(
      true,
    );
    expect(
      hasDesignSource({
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        originalFilename: 'a.docx',
      }),
    ).toBe(true);
    expect(hasDesignSource({ contentType: 'text/plain', originalFilename: 'a.txt' })).toBe(false);
  });

  it('counts what filled the fields', () => {
    expect(mappingCounts(mapping)).toEqual(['1 role', '2 bullets', '1 skill']);
  });
});
