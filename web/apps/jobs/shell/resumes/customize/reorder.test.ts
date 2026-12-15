import { describe, expect, it } from 'vitest';

import type { ResumeMapping } from '../data/resumesApi';
import { FOCUS_PRESETS, reorderMappingForFocus } from './reorder';

function sampleMapping(): ResumeMapping {
  return {
    contact: {
      name: 'Ada Dev',
      email: 'ada@example.com',
      phone: '',
      location: 'Remote',
      links: [],
    },
    summary: 'Engineer.',
    skills: [
      // Intentionally low base weight so ranking is driven by the focus match.
      { name: 'React', category: 'frontend', tags: ['react', 'frontend'], weight: 1 },
      // Higher base weight, but does not match the focus.
      { name: 'PostgreSQL', category: 'database', tags: ['sql', 'database'], weight: 5 },
    ],
    experience: [
      {
        company: 'Acme',
        role: 'Backend Engineer',
        start: '2019',
        end: '2021',
        bullets: [{ text: 'Built REST APIs', tags: ['java'] }],
      },
      {
        company: 'Globex',
        role: 'React Developer',
        start: '2021',
        end: '2024',
        bullets: [
          { text: 'Wrote internal documentation', tags: [] },
          { text: 'Built React components', tags: ['react'] },
        ],
      },
    ],
    projects: [
      {
        name: 'CLI Tool',
        tags: ['go'],
        bullets: [{ text: 'Command line parser', tags: ['go'] }],
      },
      {
        name: 'React Dashboard',
        tags: ['react'],
        bullets: [{ text: 'React charts', tags: ['react'] }],
      },
    ],
    education: [],
    certifications: [],
  };
}

describe('reorderMappingForFocus', () => {
  it('ranks skills matching the focus higher than non-matching skills', () => {
    const result = reorderMappingForFocus(sampleMapping(), 'react');

    const reactIndex = result.skills.findIndex((s) => s.name === 'React');
    const pgIndex = result.skills.findIndex((s) => s.name === 'PostgreSQL');

    expect(reactIndex).toBeLessThan(pgIndex);
    // The focus match boosts the matching skill's weight above the higher base weight.
    expect(result.skills[0]?.name).toBe('React');
  });

  it('ranks experience and its bullets by relevance to the focus', () => {
    const result = reorderMappingForFocus(sampleMapping(), 'react');

    const reactExpIndex = result.experience.findIndex((e) => e.role === 'React Developer');
    const backendExpIndex = result.experience.findIndex((e) => e.role === 'Backend Engineer');
    expect(reactExpIndex).toBeLessThan(backendExpIndex);

    const reactExp = result.experience[reactExpIndex];
    expect(reactExp?.bullets[0]?.text).toContain('React');
  });

  it('ranks projects matching the focus higher than non-matching projects', () => {
    const result = reorderMappingForFocus(sampleMapping(), 'react');

    const dashIndex = result.projects.findIndex((p) => p.name === 'React Dashboard');
    const cliIndex = result.projects.findIndex((p) => p.name === 'CLI Tool');

    expect(dashIndex).toBeLessThan(cliIndex);
  });

  it('is case-insensitive for the focus keyword', () => {
    const result = reorderMappingForFocus(sampleMapping(), 'REACT');
    expect(result.skills[0]?.name).toBe('React');
    expect(result.projects[0]?.name).toBe('React Dashboard');
  });

  it('does not mutate the input mapping', () => {
    const input = sampleMapping();
    const snapshot = structuredClone(input);

    const result = reorderMappingForFocus(input, 'react');

    // Input is left untouched...
    expect(input).toEqual(snapshot);
    // ...and the ordering actually changed in the returned value.
    expect(result).not.toBe(input);
    expect(input.skills[0]?.name).toBe('React');
    expect(input.projects[0]?.name).toBe('CLI Tool');
    expect(result.projects[0]?.name).toBe('React Dashboard');
  });

  it('returns the mapping unchanged for an empty or whitespace focus', () => {
    const input = sampleMapping();

    expect(reorderMappingForFocus(input, '')).toBe(input);
    expect(reorderMappingForFocus(input, '   ')).toBe(input);
  });

  it('does not throw on a degenerate mapping with empty sections', () => {
    const empty: ResumeMapping = {
      contact: { name: '', email: '', phone: '', location: '', links: [] },
      summary: '',
      skills: [],
      experience: [],
      projects: [],
      education: [],
      certifications: [],
    };

    const result = reorderMappingForFocus(empty, 'react');

    expect(result.skills).toEqual([]);
    expect(result.experience).toEqual([]);
    expect(result.projects).toEqual([]);
  });

  it('exposes focus presets that resolve to valid reorders', () => {
    expect(FOCUS_PRESETS.length).toBeGreaterThan(0);
    for (const preset of FOCUS_PRESETS) {
      expect(preset.focus).toBeTruthy();
      expect(() => reorderMappingForFocus(sampleMapping(), preset.focus)).not.toThrow();
    }
  });
});
