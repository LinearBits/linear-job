import { describe, expect, it } from 'vitest';
import {
  parseJsonResumeImport,
  resumeStandaloneHtml,
} from './resumePortableImport';

describe('resumePortableImport', () => {
  it('parses standard JSON Resume schema into canonical ResumeMapping', () => {
    const parsed = parseJsonResumeImport(
      JSON.stringify({
        basics: {
          name: 'Grace Hopper',
          label: 'Principal Systems Architect',
          email: 'grace@example.com',
          summary: 'Built the first compiler.',
          location: { city: 'New York', region: 'NY' },
          profiles: [{ network: 'GitHub', url: 'https://github.com/grace' }],
        },
        work: [
          {
            name: 'Compiler Corp',
            position: 'Staff Engineer',
            startDate: '2020-01',
            highlights: ['Cut compile time by 60%'],
          },
        ],
        skills: [{ name: 'Languages', keywords: ['Go', 'Rust'] }],
      }),
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.mapping.contact?.name).toBe('Grace Hopper');
    expect(parsed?.mapping.contact?.location).toBe('New York, NY');
    expect(parsed?.mapping.experience?.[0]?.company).toBe('Compiler Corp');
    expect(parsed?.mapping.skills?.map((s) => s.name)).toEqual(['Go', 'Rust']);
  });

  it('exports standalone HTML with optional redaction', () => {
    const imported = parseJsonResumeImport(
      JSON.stringify({ basics: { name: 'Ada Lovelace', email: 'ada@example.com' } }),
    );
    const redacted = resumeStandaloneHtml(imported!.mapping, 'Ada CV', { redactContact: true });
    expect(redacted).toContain('Ada Lovelace');
    expect(redacted).not.toContain('ada@example.com');
  });
});
