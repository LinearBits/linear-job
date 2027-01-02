import { describe, expect, it } from 'vitest';
import {
  BUILTIN_JOBS_FEATURES,
  JobsFeatureRegistry,
  jobsFeatureRegistry,
} from './featureRegistry';

describe('JobsFeatureRegistry', () => {
  it('validates slugs, rejects duplicates, and iterates deterministically', () => {
    const reg = new JobsFeatureRegistry();
    reg.register({
      id: 'zeta-tool',
      label: 'Zeta',
      shortLabel: 'Z',
      summary: 'Last',
      group: 'apply',
      slots: ['home'],
      keywords: 'z',
    });
    reg.register({
      id: 'alpha-tool',
      label: 'Alpha',
      shortLabel: 'A',
      summary: 'First',
      group: 'pipeline',
      slots: ['pipeline'],
      keywords: 'a',
    });

    expect(reg.listAll().map((f) => f.id)).toEqual(['alpha-tool', 'zeta-tool']);
    expect(() =>
      reg.register({
        id: 'Bad Slug!',
        label: 'Bad',
        shortLabel: 'B',
        summary: 'Bad',
        group: 'apply',
        slots: ['home'],
        keywords: '',
      }),
    ).toThrow(/invalid feature id/i);
    expect(() =>
      reg.register({
        id: 'alpha-tool',
        label: 'Dup',
        shortLabel: 'D',
        summary: 'Dup',
        group: 'apply',
        slots: ['home'],
        keywords: '',
      }),
    ).toThrow(/duplicate feature id/i);
  });

  it('registers all built-in elastic tools and filters by slot and keyword', () => {
    expect(jobsFeatureRegistry.listAll().length).toBe(BUILTIN_JOBS_FEATURES.length);
    expect(jobsFeatureRegistry.listAll().length).toBeGreaterThanOrEqual(19);

    const homeTools = jobsFeatureRegistry.listForSlot('home');
    expect(homeTools.some((t) => t.id === 'smart-apply')).toBe(true);
    expect(homeTools.some((t) => t.id === 'jd-analyzer')).toBe(true);

    const matches = jobsFeatureRegistry.search('ghost risk');
    expect(matches.some((t) => t.id === 'pipeline-health')).toBe(true);
  });
});
