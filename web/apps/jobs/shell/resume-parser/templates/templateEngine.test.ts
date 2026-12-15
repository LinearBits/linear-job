import { describe, expect, it } from 'vitest';
import type { ParsedResume } from '../lib/types';
import { getResumeTemplate, RESUME_TEMPLATES } from './catalog';
import { resumeTemplateEngine } from './templateEngine';
import { RESUME_WIDGET_IDS } from './types';

const resume: ParsedResume = {
  name: 'Zoë Rivera',
  headline: 'Platform Engineer',
  email: 'zoe@example.com',
  phone: '',
  location: 'Chicago, IL',
  links: ['zoe.dev'],
  summary: 'Builds dependable systems.',
  skills: ['Python', 'Kubernetes'],
  experience: [
    {
      role: 'Senior Engineer',
      company: 'Linear Labs',
      location: 'Chicago, IL',
      startDate: '2022',
      endDate: '',
      current: true,
      highlights: ['Reduced deploy time by 40%.'],
    },
  ],
  education: [],
  projects: [],
  awards: ['Engineering Excellence Award'],
  publications: ['Streaming at Scale'],
  certifications: [],
  languages: ['English'],
};

describe('resume template engine', () => {
  it('expands selected widgets in template order without mutating the resume', () => {
    const before = structuredClone(resume);
    const expanded = resumeTemplateEngine.expand(resume, getResumeTemplate('signal'), [
      'experience',
      'contact',
      'skills',
    ]);

    expect(expanded.widgets.map((widget) => widget.id)).toEqual([
      'contact',
      'skills',
      'experience',
    ]);
    expect(expanded.widgets[2]?.blocks[0]).toMatchObject({
      kind: 'entries',
      entries: [{ title: 'Senior Engineer', meta: '2022 — Present' }],
    });
    expect(resume).toEqual(before);
  });

  it('ships a complete, varied template catalog and falls back deterministically', () => {
    expect(RESUME_TEMPLATES).toHaveLength(8);
    expect(new Set(RESUME_TEMPLATES.map((template) => template.id)).size).toBe(8);
    for (const template of RESUME_TEMPLATES) {
      expect(template.order).toHaveLength(RESUME_WIDGET_IDS.length);
      expect(new Set(template.order)).toEqual(new Set(RESUME_WIDGET_IDS));
      const expanded = resumeTemplateEngine.expand(resume, template);
      expect(expanded.widgets.find(({ id }) => id === 'awards')?.blocks).toEqual([
        { kind: 'list', items: ['Engineering Excellence Award'] },
      ]);
      expect(expanded.widgets.find(({ id }) => id === 'publications')?.blocks).toEqual([
        { kind: 'list', items: ['Streaming at Scale'] },
      ]);
    }
    expect(RESUME_TEMPLATES.filter((template) => template.category === 'classic')).toHaveLength(4);
    expect(new Set(RESUME_TEMPLATES.map((template) => template.layout))).toEqual(
      new Set(['split', 'stacked', 'centered', 'sidebar']),
    );
    expect(
      RESUME_TEMPLATES.filter((template) => template.format === 'cv').map(({ id }) => id),
    ).toEqual(['cambridge', 'counsel']);
    expect(getResumeTemplate('missing').id).toBe('signal');
  });
});
