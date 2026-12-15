import { describe, expect, it } from 'vitest';
import type { ResumeMapping, ResumeParseProposal } from '../data/resumesApi';
import {
  compareReading,
  readingBannerText,
  readingCounts,
  removeProposalPaths,
  ungroundedLines,
} from './parseProposal';

function mapping(overrides: Partial<ResumeMapping> = {}): ResumeMapping {
  return {
    contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: '', location: '', links: [] },
    summary: 'Engineer.',
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
    ...overrides,
  };
}

const reading = mapping({
  contact: {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '555-0100',
    location: 'London',
    links: ['https://ada.dev', 'https://made-up.example'],
  },
  skills: [
    { name: 'Go', category: 'Languages', tags: [], weight: 1 },
    { name: 'Rust', category: '', tags: [], weight: 1 },
    { name: 'Kubernetes', category: 'Ops', tags: [], weight: 1 },
    { name: 'Wizardry', category: '', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'Analytical Engines',
      role: 'Engineer',
      start: '2020',
      end: 'Present',
      bullets: [
        { text: 'Built the engine', tags: [] },
        { text: 'Invented a thing', tags: [] },
        { text: 'Wrote notes', tags: [] },
      ],
    },
    {
      company: 'Babbage & Co',
      role: 'Intern',
      start: '2019',
      end: '2020',
      bullets: [{ text: 'Fetched tea', tags: [] }],
    },
  ],
  projects: [
    {
      name: 'Notes',
      tags: ['math', 'poetry', 'fiction'],
      bullets: [{ text: 'First program', tags: [] }],
    },
  ],
  certifications: [{ name: 'Cert A', issuer: 'Board' }, 'Cert B'],
  awards: ['Medal', 'Fake prize'],
});

describe('removeProposalPaths', () => {
  it('removes list items from the highest index down, wherever the paths come in', () => {
    const next = removeProposalPaths(reading, [
      'skills.1',
      'experience.0.bullets.0',
      'skills.3',
      'experience.0.bullets.2',
      'projects.0.tags.0',
      'projects.0.tags.2',
      'contact.links.1',
      'certifications.1',
      'awards.1',
    ]);
    expect(next.skills.map((skill) => skill.name)).toEqual(['Go', 'Kubernetes']);
    expect(next.experience[0]!.bullets.map((bullet) => bullet.text)).toEqual(['Invented a thing']);
    expect(next.experience[1]!.bullets).toHaveLength(1);
    expect(next.projects[0]!.tags).toEqual(['poetry']);
    expect(next.contact.links).toEqual(['https://ada.dev']);
    expect(next.certifications).toEqual([{ name: 'Cert A', issuer: 'Board' }]);
    expect(next.awards).toEqual(['Medal']);
  });

  it('empties text fields and leaves the reading itself untouched', () => {
    const next = removeProposalPaths(reading, [
      'contact.phone',
      'experience.1.start',
      'skills.2.category',
      'certifications.0.issuer',
      // A field and its item: the field empties first, then the item goes.
      'skills.0.category',
      'skills.0',
    ]);
    expect(next.contact.phone).toBe('');
    expect(next.experience[1]!.start).toBe('');
    expect(next.skills.map((skill) => [skill.name, skill.category])).toEqual([
      ['Rust', ''],
      ['Kubernetes', ''],
      ['Wizardry', ''],
    ]);
    expect(next.certifications[0]).toEqual({ name: 'Cert A', issuer: '' });
    expect(reading.contact.phone).toBe('555-0100');
    expect(reading.skills).toHaveLength(4);
  });

  it('returns the same mapping when nothing is removed and ignores paths that point nowhere', () => {
    expect(removeProposalPaths(reading, [])).toBe(reading);
    const next = removeProposalPaths(reading, ['skills.99', 'experience.7.bullets.0', 'nope.1']);
    expect(next).toEqual(reading);
  });
});

describe('reading summary', () => {
  const proposal: ResumeParseProposal = {
    mapping: reading,
    parseMode: 'ai',
    basedOnVersion: 3,
    createdAt: '2026-11-17T00:00:00Z',
    diagnostics: {
      parserId: 'p',
      engine: 'byok-ai',
      producedAt: '2026-11-17T00:00:00Z',
      diagnostics: {
        confidence: 0.8,
        recognizedSections: [],
        missingFields: [],
        warnings: [],
        metrics: {},
        ungrounded: [
          { path: 'skills.3', text: 'Wizardry' },
          { path: 'experience.0.bullets.1', text: 'Invented a thing' },
        ],
      },
    },
  };

  it('counts roles, bullets across roles and projects, and skills', () => {
    expect(readingCounts(reading)).toEqual({ roles: 2, bullets: 5, skills: 4 });
  });

  it('says what was found and how many lines the file does not hold', () => {
    expect(readingBannerText(proposal)).toBe(
      'We finished reading your file — 2 roles, 5 bullets, 4 skills; 2 lines not found word-for-word in your file.',
    );
    expect(ungroundedLines(proposal)).toHaveLength(2);
    expect(
      readingBannerText({
        ...proposal,
        diagnostics: {
          ...proposal.diagnostics,
          diagnostics: { ...proposal.diagnostics.diagnostics, ungrounded: undefined },
        },
      }),
    ).toBe('We finished reading your file — 2 roles, 5 bullets, 4 skills.');
  });
});

describe('compareReading', () => {
  const current = mapping({
    skills: [
      { name: 'Go', category: 'Languages', tags: [], weight: 1 },
      { name: 'Python', category: '', tags: [], weight: 1 },
      { name: 'Wizardry', category: '', tags: [], weight: 1 },
    ],
    experience: [
      {
        company: 'Analytical Engines',
        role: 'Engineer',
        start: '2021',
        end: 'Present',
        bullets: [
          { text: 'Built the engine', tags: [] },
          { text: 'Wrote notes', tags: [] },
          { text: 'Led a team', tags: [] },
        ],
      },
      { company: 'Old Corp', role: 'Clerk', start: '2010', end: '2012', bullets: [] },
    ],
  });

  const sections = compareReading(current, reading, [
    { path: 'skills.3', text: 'Wizardry' },
    { path: 'experience.0.bullets.1', text: 'Invented a thing' },
    { path: 'skills.2.category', text: 'Ops' },
  ]);
  const byId = Object.fromEntries(sections.map((section) => [section.id, section]));

  it('lists new, dropped and changed lines section by section', () => {
    expect(byId.contact!.rows.map((row) => [row.kind, row.label, row.text])).toEqual([
      ['added', 'Phone', '555-0100'],
      ['added', 'Location', 'London'],
      ['added', 'Link', 'https://ada.dev'],
      ['added', 'Link', 'https://made-up.example'],
    ]);
    expect(byId.summary).toBeUndefined();

    const skills = byId.skills!.rows.map((row) => [row.kind, row.text, row.path]);
    expect(skills).toContainEqual(['added', 'Rust', 'skills.1']);
    expect(skills).toContainEqual(['added', 'Kubernetes', 'skills.2']);
    expect(skills).toContainEqual(['removed', 'Python', undefined]);

    const experience = byId.experience!.rows.map((row) => [row.kind, row.label, row.text]);
    expect(experience).toContainEqual(['changed', 'Start', '2020']);
    expect(experience).toContainEqual(['added', 'Bullet', 'Invented a thing']);
    expect(experience).toContainEqual(['removed', 'Bullet', 'Led a team']);
    expect(experience).toContainEqual(['added', 'Role', 'Intern · Babbage & Co · 2019 – 2020']);
    expect(experience).toContainEqual(['added', 'Bullet', 'Fetched tea']);
    expect(experience).toContainEqual(['removed', 'Role', 'Clerk · Old Corp · 2010 – 2012']);
    expect(byId.experience!.rows.find((row) => row.label === 'Start')?.before).toBe('2021');
  });

  it('shows every flagged line, even one the current version already has', () => {
    // "Wizardry" is in both versions; it still shows, flagged, so it can be removed.
    expect(byId.skills!.rows).toContainEqual(
      expect.objectContaining({ kind: 'same', text: 'Wizardry', path: 'skills.3' }),
    );
    expect(byId.skills!.rows).toContainEqual(
      expect.objectContaining({ path: 'skills.2.category', label: 'Skill group', text: 'Ops' }),
    );
    expect(byId.skills!.flagged).toBe(2);
    expect(byId.experience!.flagged).toBe(1);
  });

  it('finds nothing to show when the reading matches', () => {
    expect(compareReading(current, current)).toEqual([]);
  });
});
