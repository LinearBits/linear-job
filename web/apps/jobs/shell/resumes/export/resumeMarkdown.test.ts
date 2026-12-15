import { describe, expect, it } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import { jsonResume, resumeLatex, resumeMarkdown } from './resumeMarkdown';

describe('resumeMarkdown', () => {
  it('preserves plain string skills and plain string bullets in markdown export', () => {
    const rawMapping = {
      contact: {
        name: 'Alex Developer',
        email: 'alex@example.com',
      },
      summary: 'Senior Cloud Engineer building distributed systems.',
      skills: ['Rust', 'Kubernetes', 'Go'] as any,
      experience: [
        {
          role: 'Principal Engineer',
          company: 'Cloud Corp',
          bullets: [
            'Designed multi-region failover architecture',
            'Reduced compute spend by 35%',
          ] as any,
        },
      ],
      projects: [
        {
          name: 'HyperSync',
          bullets: ['Built zero-copy replication stream'] as any,
        },
      ],
    } as unknown as ResumeMapping;

    const md = resumeMarkdown(rawMapping);
    expect(md).toContain('# Alex Developer');
    expect(md).toContain('## Skills');
    expect(md).toContain('Rust, Kubernetes, Go');
    expect(md).toContain('- Designed multi-region failover architecture');
    expect(md).toContain('- Reduced compute spend by 35%');
    expect(md).toContain('- Built zero-copy replication stream');
  });

  it('escapes special characters and generates clean markdown headings', () => {
    const mapping = {
      contact: { name: 'Dev *Specialist*' },
      summary: 'Working with C++ & C#.',
      skills: [{ name: 'C++' }, { name: 'C#' }],
      experience: [],
    } as unknown as ResumeMapping;
    const md = resumeMarkdown(mapping);
    expect(md).toContain('# Dev \\*Specialist\\*');
    expect(md).toContain('Working with C++ & C\\#.');
    expect(md).toContain('C++, C\\#');
  });
});

describe('headline, tagline, and project role', () => {
  const mapping = {
    contact: {
      name: 'Jordan Rivera',
      headline: 'Senior Software Development Engineer',
      tagline: 'Java Full Stack | React | AWS',
      email: '',
      phone: '',
      location: '',
      links: [],
    },
    summary: '',
    skills: [],
    experience: [{ role: 'Engineer', company: 'Acme', start: '', end: '', bullets: [] }],
    projects: [
      {
        name: 'LinearBits',
        role: 'Independent Product Development',
        link: 'linearbits.com',
        tags: [],
        bullets: [],
      },
    ],
    education: [],
    certifications: [],
  } as ResumeMapping;

  it('prints them under the name and beside the project name in Markdown', () => {
    const md = resumeMarkdown(mapping);
    expect(md).toContain(
      '# Jordan Rivera\n\n**Senior Software Development Engineer**  \nJava Full Stack \\| React \\| AWS',
    );
    expect(md).toContain(
      '### [LinearBits](https://linearbits.com) — Independent Product Development',
    );
  });

  it('carries them into JSON Resume', () => {
    const json = jsonResume(mapping) as Record<string, any>;
    expect(json.basics).toMatchObject({
      label: 'Senior Software Development Engineer',
      tagline: 'Java Full Stack | React | AWS',
    });
    expect(json.projects[0]).toMatchObject({ roles: ['Independent Product Development'] });
  });

  it('falls back to the latest role for the JSON Resume label', () => {
    const json = jsonResume({
      ...mapping,
      contact: { ...mapping.contact, headline: '', tagline: '' },
    }) as Record<string, any>;
    expect(json.basics.label).toBe('Engineer');
    expect(json.basics).not.toHaveProperty('tagline');
  });

  it('exports clean single-column LaTeX (.tex) escaping special characters', () => {
    const tex = resumeLatex({
      ...mapping,
      summary: 'Cut latency by 45% & saved $50,000 in C# / C++ systems.',
    });
    expect(tex).toContain('\\documentclass[10pt,letterpaper]{article}');
    expect(tex).toContain('\\textbf{Jordan Rivera}');
    expect(tex).toContain('Cut latency by 45\\% \\& saved \\$50,000 in C\\# / C++ systems.');
    expect(tex).toContain('\\section*{Experience}');
  });
});
