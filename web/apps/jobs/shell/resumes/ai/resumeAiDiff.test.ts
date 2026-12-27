import { describe, expect, it } from 'vitest';
import {
  applyAcceptedChanges,
  listResumePlaceholders,
  rebaseAcceptedChanges,
} from './resumeAiDiff';
import { certList, type ResumeMapping, type ResumeDiffChange } from '../data/resumesApi';

const baseMapping: ResumeMapping = {
  contact: { name: 'Dev', email: 'dev@example.com', phone: '', location: '', links: [] },
  summary: 'Software engineer building web apps.',
  skills: [
    { name: 'React', category: 'Frontend', tags: [], weight: 1 },
    { name: 'Node.js', category: 'Backend', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'Acme',
      role: 'Developer',
      start: '2020',
      end: 'Present',
      bullets: [
        { text: 'Built features.', tags: [] },
        { text: 'Fixed bugs.', tags: [] },
      ],
    },
  ],
  projects: [
    {
      name: 'Portfolio',
      tags: [],
      bullets: [{ text: 'Created personal site.', tags: [] }],
    },
  ],
  education: [],
  certifications: [],
};

describe('resumeAiDiff', () => {
  it('detects bracketed placeholders', () => {
    expect(listResumePlaceholders(baseMapping)).toEqual([]);

    const withPlaceholders: ResumeMapping = {
      ...baseMapping,
      summary: 'Delivered [X]% speedup across services.',
      experience: [
        {
          company: 'Acme',
          role: 'Developer',
          start: '2020',
          end: 'Present',
          bullets: [{ text: 'Cut latency by [cut X% latency] using Redis.', tags: [] }],
        },
      ],
    };

    expect(listResumePlaceholders(withPlaceholders)).toEqual(['[X]', '[cut X% latency]']);
  });

  it('finds an issuer left blank and does not mistake a citation for one', () => {
    const mapping: ResumeMapping = {
      ...baseMapping,
      certifications: [{ name: 'CKA', issuer: '[Issuer]', date: '2026' }],
      publications: [
        '[1] A. Hassan, "Fast joins," VLDB, 2025. [Online]. See also [2-4], [6, 9] and [J1].',
        '[Your Name]. "[Paper title]." [Journal], [Year].',
      ],
    };
    expect(listResumePlaceholders(mapping)).toEqual([
      '[Issuer]',
      '[Your Name]',
      '[Paper title]',
      '[Journal]',
      '[Year]',
    ]);
    // In a bullet the same brackets hold a number the person has to replace.
    const bullets = [{ text: 'Cut costs for [2] teams.', tags: [] }];
    expect(
      listResumePlaceholders({
        ...baseMapping,
        experience: [{ ...baseMapping.experience[0]!, bullets }],
      }),
    ).toEqual(['[2]']);
  });

  it('applies all changes when all ids are accepted', () => {
    const updated: ResumeMapping = {
      ...baseMapping,
      summary: 'Senior Software Engineer architecting scalable systems.',
    };
    const changes: ResumeDiffChange[] = [
      {
        id: 'diff-summary',
        path: 'summary',
        section: 'summary',
        title: 'Summary',
        before: baseMapping.summary,
        after: updated.summary,
        reason: 'Better tone',
        placeholder: false,
      },
    ];

    const result = applyAcceptedChanges(baseMapping, updated, new Set(['diff-summary']), changes);
    expect(result.summary).toBe(updated.summary);
  });

  it('selectively applies only checked changes', () => {
    const updated: ResumeMapping = {
      ...baseMapping,
      summary: 'Polished summary.',
      experience: [
        {
          company: 'Acme',
          role: 'Developer',
          start: '2020',
          end: 'Present',
          bullets: [
            { text: 'Polished bullet 1.', tags: [] },
            { text: 'Polished bullet 2.', tags: [] },
          ],
        },
      ],
    };
    const changes: ResumeDiffChange[] = [
      {
        id: 'diff-summary',
        path: 'summary',
        section: 'summary',
        title: 'Summary',
        before: baseMapping.summary,
        after: updated.summary,
        reason: 'Polished summary',
        placeholder: false,
      },
      {
        id: 'diff-exp-0-bullet-0',
        path: 'experience[0].bullets[0]',
        section: 'experience',
        title: 'Bullet 1',
        before: 'Built features.',
        after: 'Polished bullet 1.',
        reason: 'Action verbs',
        placeholder: false,
      },
      {
        id: 'diff-exp-0-bullet-1',
        path: 'experience[0].bullets[1]',
        section: 'experience',
        title: 'Bullet 2',
        before: 'Fixed bugs.',
        after: 'Polished bullet 2.',
        reason: 'Added metrics',
        placeholder: false,
      },
    ];

    // Accept only summary and bullet 0, reject bullet 1
    const accepted = new Set(['diff-summary', 'diff-exp-0-bullet-0']);
    const result = applyAcceptedChanges(baseMapping, updated, accepted, changes);

    expect(result.summary).toBe('Polished summary.');
    expect(result.experience[0]?.bullets[0]?.text).toBe('Polished bullet 1.');
    // Rejected change remains original
    expect(result.experience[0]?.bullets[1]?.text).toBe('Fixed bugs.');
  });

  it('removes every accepted bullet and role, not the ones that slid into their place', () => {
    const bullet = (text: string) => ({ text, tags: [] });
    const role = (company: string, bullets: string[]) => ({
      company,
      role: 'Developer',
      start: '2020',
      end: 'Present',
      bullets: bullets.map(bullet),
    });
    const original: ResumeMapping = {
      ...baseMapping,
      experience: [
        role('Acme', ['One.', 'Two.', 'Three.', 'Four.', 'Five.']),
        role('Beta', ['Beta one.']),
        role('Gamma', ['Gamma one.']),
      ],
    };
    const updated: ResumeMapping = {
      ...baseMapping,
      experience: [role('Acme', ['One.', '', 'Three, sharper.'])],
    };
    const change = (id: string, path: string, after: string): ResumeDiffChange => ({
      id,
      path,
      section: 'experience',
      title: id,
      before: '',
      after,
      reason: '',
      placeholder: false,
    });
    const changes = [
      change('blank-1', 'experience[0].bullets[1]', ''),
      change('edit-2', 'experience[0].bullets[2]', 'Three, sharper.'),
      change('del-3', 'experience[0].bullets[3]', ''),
      change('del-4', 'experience[0].bullets[4]', ''),
      change('role-1', 'experience[1]', ''),
      change('role-2', 'experience[2]', ''),
      change('keep', 'summary', 'Unaccepted summary.'),
    ];
    const accepted = new Set(changes.filter((c) => c.id !== 'keep').map((c) => c.id));

    const result = applyAcceptedChanges(original, updated, accepted, changes);

    expect(result.experience.map((exp) => exp.company)).toEqual(['Acme']);
    expect(result.experience[0]?.bullets.map((b) => b.text)).toEqual(['One.', 'Three, sharper.']);
    expect(result.summary).toBe(baseMapping.summary);
  });

  it('does not flag standard markdown links as placeholders', () => {
    const withMarkdownLinks: ResumeMapping = {
      ...baseMapping,
      summary: 'Engineered [Acme Dashboard](https://acme.org) with [Go](https://go.dev).',
      projects: [
        {
          name: '[Project Alpha](https://github.com/project)',
          tags: [],
          bullets: [{ text: 'Implemented [OIDC spec](https://openid.net/specs).', tags: [] }],
        },
      ],
    };
    expect(listResumePlaceholders(withMarkdownLinks)).toEqual([]);
    expect(listResumePlaceholders(withMarkdownLinks)).toEqual([]);
  });

  it('applies newly added roles and education changes', () => {
    const updated: ResumeMapping = {
      ...baseMapping,
      experience: [
        ...baseMapping.experience,
        {
          company: 'LinearBits',
          role: 'Staff Architect',
          start: '2023',
          end: 'Present',
          bullets: [{ text: 'Built real-time collaboration engines.', tags: [] }],
        },
      ],
      education: [
        {
          school: 'Stanford University',
          degree: 'M.S. Computer Science',
          start: '2018',
          end: '2020',
          details: 'Specialization in AI',
        },
      ],
      certifications: [
        {
          name: 'AWS Solutions Architect Professional',
        },
      ],
    };

    const changes: ResumeDiffChange[] = [
      {
        id: 'diff-exp-1',
        path: 'experience[1]',
        section: 'experience',
        title: 'Added Role',
        before: '',
        after: 'Built real-time collaboration engines.',
        reason: 'Added new role',
        placeholder: false,
      },
      {
        id: 'diff-edu-0',
        path: 'education[0]',
        section: 'education',
        title: 'Education',
        before: '',
        after: 'Stanford University',
        reason: 'Added education',
        placeholder: false,
      },
      {
        id: 'diff-cert-0',
        path: 'certifications[0]',
        section: 'certifications',
        title: 'Certification',
        before: '',
        after: 'AWS Solutions Architect Professional',
        reason: 'Added certification',
        placeholder: false,
      },
    ];

    const accepted = new Set(['diff-exp-1', 'diff-edu-0', 'diff-cert-0']);
    const result = applyAcceptedChanges(baseMapping, updated, accepted, changes);

    expect(result.experience).toHaveLength(2);
    expect(result.experience[1]?.company).toBe('LinearBits');
    expect(result.education).toHaveLength(1);
    expect(result.education[0]?.school).toBe('Stanford University');
    expect(result.certifications).toHaveLength(1);
    expect(certList(result.certifications)[0]?.name).toBe('AWS Solutions Architect Professional');
  });
});

describe('rebaseAcceptedChanges', () => {
  const bulletChange = (after: string): ResumeDiffChange => ({
    id: 'diff-exp-0-bullet-0',
    path: 'experience[0].bullets[0]',
    section: 'experience',
    title: 'Bullet',
    before: 'Built features.',
    after,
    reason: '',
    placeholder: false,
  });
  const aiVersion: ResumeMapping = {
    ...baseMapping,
    experience: [
      {
        ...baseMapping.experience[0]!,
        bullets: [
          { text: 'Shipped 12 features used by 40k people.', tags: [] },
          { text: 'Fixed bugs.', tags: [] },
        ],
      },
    ],
  };

  it('keeps edits made while the AI ran, even with every change accepted', () => {
    const edited: ResumeMapping = { ...baseMapping, summary: 'Edited while AI ran.' };
    const change = bulletChange('Shipped 12 features used by 40k people.');
    const merged = rebaseAcceptedChanges(edited, baseMapping, aiVersion, new Set([change.id]), [
      change,
    ]);
    expect(merged?.summary).toBe('Edited while AI ran.');
    expect(merged?.experience[0]!.bullets[0]!.text).toBe('Shipped 12 features used by 40k people.');
  });

  it('applies as before when nothing changed meanwhile', () => {
    const change = bulletChange('Shipped 12 features used by 40k people.');
    expect(
      rebaseAcceptedChanges(baseMapping, baseMapping, aiVersion, new Set([change.id]), [change]),
    ).toBe(aiVersion);
  });

  it('still applies a summary change after a bullet was added elsewhere', () => {
    const edited: ResumeMapping = {
      ...baseMapping,
      experience: [
        {
          ...baseMapping.experience[0]!,
          bullets: [...baseMapping.experience[0]!.bullets, { text: 'Added meanwhile.', tags: [] }],
        },
      ],
    };
    const summary: ResumeDiffChange = {
      id: 'diff-summary',
      path: 'summary',
      section: 'summary',
      title: 'Summary',
      before: baseMapping.summary,
      after: 'A sharper summary.',
      reason: '',
      placeholder: false,
    };
    const merged = rebaseAcceptedChanges(
      edited,
      baseMapping,
      { ...baseMapping, summary: 'A sharper summary.' },
      new Set([summary.id]),
      [summary],
    );
    expect(merged?.summary).toBe('A sharper summary.');
    expect(merged?.experience[0]!.bullets.at(-1)!.text).toBe('Added meanwhile.');
  });

  it('refuses when a list no longer lines up with what the AI saw', () => {
    const edited: ResumeMapping = {
      ...baseMapping,
      experience: [
        {
          ...baseMapping.experience[0]!,
          bullets: [
            { text: 'A new first bullet.', tags: [] },
            ...baseMapping.experience[0]!.bullets,
          ],
        },
      ],
    };
    const change = bulletChange('Shipped 12 features used by 40k people.');
    expect(
      rebaseAcceptedChanges(edited, baseMapping, aiVersion, new Set([change.id]), [change]),
    ).toBeNull();
  });
});
