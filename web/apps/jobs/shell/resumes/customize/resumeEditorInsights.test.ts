import { describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import { scoreResume } from '../resumeScore';
import {
  analyzeResume,
  countResumeContent,
  countWords,
  estimateResumePages,
  findResumeMatches,
  getResumeActionableIssues,
  listResumeTextFields,
} from './resumeEditorInsights';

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

function completeMapping(): ResumeMapping {
  return {
    contact: {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+44 20 7946 0958',
      location: 'London, UK',
      links: ['https://example.com/ada'],
    },
    summary:
      'Platform engineer who builds reliable developer systems, leads cross-functional delivery, and turns complex infrastructure challenges into measurable customer outcomes.',
    skills: [
      { name: 'TypeScript', category: 'Web', tags: [], weight: 2 },
      { name: 'Go', category: 'Backend', tags: [], weight: 2 },
      { name: 'PostgreSQL', category: 'Data', tags: [], weight: 2 },
      { name: 'Kubernetes', category: 'Platform', tags: [], weight: 2 },
      { name: 'AWS', category: 'Cloud', tags: [], weight: 2 },
    ],
    experience: [
      {
        company: 'Analytical Engines',
        role: 'Principal Engineer',
        start: '2021',
        end: 'Present',
        bullets: [
          {
            text: 'Reduced deployment time by 42% through automated release pipelines and safer progressive delivery controls.',
            tags: [],
          },
          {
            text: 'Led 12 engineers to deliver a resilient platform serving 3 million monthly requests.',
            tags: [],
          },
        ],
      },
    ],
    projects: [
      {
        name: 'Open Compiler',
        tags: [],
        bullets: [
          {
            text: 'Built a typed compiler that improved build throughput by 25% across 80 repositories.',
            tags: [],
          },
        ],
      },
    ],
    education: [
      {
        school: 'University of London',
        degree: 'BSc Mathematics',
        start: '2015',
        end: '2019',
        details: 'First-class honours',
      },
    ],
    certifications: [
      'Cloud Architect',
      { name: 'Kubernetes Administrator', issuer: 'CNCF', date: '2024' },
    ],
    awards: ['Engineering Excellence Award'],
    publications: ['Reliable Systems at Scale'],
    languages: ['English', 'French'],
  };
}

describe('resume editor insights', () => {
  it('counts Unicode-aware words, characters, bullets, and populated sections', () => {
    const mapping = completeMapping();
    mapping.summary = 'Built café systems — safely.';
    mapping.presentation = { hiddenSections: ['projects', 'awards'] };

    const counts = countResumeContent(mapping);

    expect(countWords('Build state-of-the-art APIs in café 2.0')).toBe(6);
    expect(counts.wordCount).toBeGreaterThan(40);
    expect(counts.characterCount).toBeGreaterThan(200);
    expect(counts.bulletCount).toBe(2);
    expect(counts.bulletsBySection).toEqual({ experience: 2, projects: 0 });
    expect(counts.sectionCount).toBe(9);
    expect(counts.visibleSectionCount).toBe(7);
    expect(counts.wordsBySection.experience).toBeGreaterThan(20);
  });

  it('omits parser-only skill categories from searchable and counted fields', () => {
    const mapping = emptyMapping();
    mapping.skills = [
      { name: 'Rust', category: 'parsed', tags: [], weight: 1 },
      { name: 'Go', category: 'Backend', tags: [], weight: 1 },
    ];

    const fields = listResumeTextFields(mapping);

    expect(fields.some((field) => field.value === 'parsed')).toBe(false);
    expect(fields.some((field) => field.value === 'Backend')).toBe(true);
    expect(findResumeMatches(mapping, 'parsed')).toEqual([]);
  });

  it('indexes parser-provided locations and project links', () => {
    const mapping = completeMapping();
    mapping.experience[0]!.location = 'Chicago, IL';
    mapping.projects[0]!.link = 'https://example.com/compiler';
    mapping.education[0]!.location = 'London, UK';

    const fields = listResumeTextFields(mapping);

    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Experience 1 location', value: 'Chicago, IL' }),
        expect.objectContaining({ label: 'Project 1 link', value: 'https://example.com/compiler' }),
        expect.objectContaining({ label: 'Education 1 location', value: 'London, UK' }),
      ]),
    );
    expect(findResumeMatches(mapping, 'example.com/compiler')).toEqual([
      expect.objectContaining({ fieldPath: ['projects', 0, 'link'] }),
    ]);
  });

  it('estimates a compact résumé as one page with low overflow risk', () => {
    const estimate = estimateResumePages(completeMapping());

    expect(estimate.estimatedPageCount).toBe(1);
    expect(estimate.estimatedLines).toBeGreaterThan(10);
    expect(estimate.linesPerPage).toBeGreaterThan(40);
    expect(estimate.pageUtilization).toBeLessThan(0.9);
    expect(estimate.overflowLines).toBe(0);
    expect(estimate.overflowRisk).toBe('low');
  });

  it('detects page overflow and responds to layout density settings', () => {
    const mapping = completeMapping();
    mapping.summary = 'Accomplished platform engineering leader. '.repeat(180);
    const standard = estimateResumePages(mapping);
    mapping.presentation = {
      fontScale: 1.2,
      lineHeight: 'relaxed',
      pageMargin: 'wide',
      sectionSpacing: 'airy',
    };
    const spacious = estimateResumePages(mapping);

    expect(standard.overflowRisk).toBe('high');
    expect(standard.estimatedPageCount).toBeGreaterThan(1);
    expect(spacious.linesPerPage).toBeLessThan(standard.linesPerPage);
    expect(spacious.estimatedLines).toBeGreaterThan(standard.estimatedLines);
    expect(spacious.pageUtilization).toBeGreaterThan(standard.pageUtilization);
  });

  it('excludes hidden sections from page estimation and visible content metrics', () => {
    const mapping = completeMapping();
    mapping.projects[0]!.bullets[0]!.text = 'Built a platform capability. '.repeat(100);
    const shown = estimateResumePages(mapping);
    mapping.presentation = { hiddenSections: ['projects'] };
    const hidden = estimateResumePages(mapping);
    const counts = countResumeContent(mapping);

    expect(hidden.estimatedLines).toBeLessThan(shown.estimatedLines);
    expect(counts.wordsBySection.projects).toBe(0);
    expect(counts.sectionCount).toBe(9);
    expect(counts.visibleSectionCount).toBe(8);
  });

  it('reports the shared strength score, bounded to 0–100', () => {
    expect(analyzeResume(emptyMapping()).score.overallScore).toBeLessThan(20);
    const complete = analyzeResume(completeMapping()).score.overallScore;
    expect(complete).toBeGreaterThanOrEqual(70);
    expect(complete).toBeLessThanOrEqual(100);
  });

  it('turns the biggest score gains into next moves with editor paths', () => {
    const issues = getResumeActionableIssues(emptyMapping(), 4);

    expect(issues).toHaveLength(4);
    expect(issues[0]).toMatchObject({
      code: 'improve-experience',
      severity: 'critical',
      fieldPath: ['experience', 0, 'role'],
    });
    expect(getResumeActionableIssues(emptyMapping(), 0)).toEqual([]);
  });

  it('flags overflow, long bullets, and duplicate bullets deterministically', () => {
    const mapping = completeMapping();
    const repeated = `Improved reliability by 20% ${'through careful platform changes '.repeat(12)}`;
    mapping.experience[0]!.bullets = [
      { text: repeated, tags: [] },
      { text: repeated, tags: [] },
    ];
    mapping.summary = 'Engineer '.repeat(900);

    const issues = getResumeActionableIssues(mapping);

    expect(issues.slice(0, 3).map((issue) => issue.code)).toEqual([
      'page-overflow',
      'long-bullets',
      'duplicate-bullets',
    ]);
    expect(issues[1]?.fieldPath).toEqual(['experience', 0, 'bullets', 0, 'text']);
  });

  it('finds every case-insensitive occurrence with structured paths and labels', () => {
    const mapping = completeMapping();
    mapping.summary = 'Orbit work for an ORBIT team.';
    mapping.experience[0]!.company = 'Orbit Labs';

    const matches = findResumeMatches(mapping, 'oRbIt');

    expect(matches).toHaveLength(3);
    expect(matches[0]).toEqual({
      fieldPath: ['summary'],
      label: 'Summary',
      value: 'Orbit work for an ORBIT team.',
      start: 0,
      end: 5,
    });
    expect(matches[1]?.start).toBe(18);
    expect(matches[2]).toMatchObject({
      fieldPath: ['experience', 0, 'company'],
      label: 'Experience 1 company',
      start: 0,
      end: 5,
    });
    expect(findResumeMatches(mapping, '   ')).toEqual([]);
  });

  it('excludes hidden content from search, visible metrics, and strength credit', () => {
    const visible = completeMapping();
    const hidden = completeMapping();
    hidden.presentation = {
      hiddenSections: ['summary', 'skills', 'experience', 'education'],
    };

    expect(findResumeMatches(hidden, 'Platform engineer')).toEqual([]);
    expect(countResumeContent(hidden).visibleSectionCount).toBeLessThan(
      countResumeContent(visible).visibleSectionCount,
    );
    expect(scoreResume(hidden).overallScore).toBeLessThan(scoreResume(visible).overallScore);
  });

  it('uses editor-compatible paths for legacy and structured certifications', () => {
    const matches = findResumeMatches(completeMapping(), 'architect');

    expect(matches.map((match) => match.fieldPath)).toEqual([['certifications', 0]]);
    expect(findResumeMatches(completeMapping(), 'cncf')[0]).toMatchObject({
      fieldPath: ['certifications', 1, 'issuer'],
      label: 'Certification 2 issuer',
    });
  });

  it('produces a deterministic aggregate without mutating its mapping', () => {
    const mapping = completeMapping();
    const snapshot = structuredClone(mapping);

    const first = analyzeResume(mapping);
    const second = analyzeResume(mapping);

    expect(first).toEqual(second);
    expect(mapping).toEqual(snapshot);
    expect(first.score).toEqual(scoreResume(mapping));
    expect(first.counts).toEqual(countResumeContent(mapping));
    expect(first.pagination).toEqual(estimateResumePages(mapping));
  });

  it('tolerates null experience/project bullets from parse payloads', () => {
    const mapping = completeMapping();
    (
      mapping.experience[0] as { bullets?: ResumeMapping['experience'][number]['bullets'] | null }
    ).bullets = null;
    (
      mapping.projects[0] as { bullets?: ResumeMapping['projects'][number]['bullets'] | null }
    ).bullets = null;

    expect(() => analyzeResume(mapping)).not.toThrow();
    expect(estimateResumePages(mapping).estimatedPageCount).toBeGreaterThanOrEqual(1);
    expect(countResumeContent(mapping).bulletCount).toBe(0);
  });

  it('tolerates sparse mappings missing contact and section arrays', () => {
    const sparse = {} as ResumeMapping;

    expect(() => analyzeResume(sparse)).not.toThrow();
    expect(estimateResumePages(sparse).estimatedPageCount).toBe(1);
    expect(listResumeTextFields(sparse).length).toBeGreaterThan(0);
    expect(countResumeContent(sparse).wordCount).toBe(0);
    expect(findResumeMatches(sparse, 'ada')).toEqual([]);
  });
});
