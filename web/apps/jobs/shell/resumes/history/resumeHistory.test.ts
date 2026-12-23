/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import { findInResume, replaceInResume } from '../workspace/findReplace';
import {
  getLastStorageWriteFailure,
  installStorageWriteMonitor,
  resetStorageWriteFailuresForTests,
} from '@/store/persistence/storage';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import {
  isoResumeDate,
  jsonResume,
  resumeFileStem,
  resumeMarkdown,
} from '../export/resumeMarkdown';
import {
  addSnapshot,
  clearDraft,
  deleteSnapshot,
  diffResumes,
  listSnapshots,
  mergeSnapshots,
  MAX_SNAPSHOTS,
  readDraft,
  renameSnapshot,
  writeDraft,
} from './resumeHistory';

function base(): ResumeMapping {
  return {
    contact: {
      name: 'Dana Rivers',
      email: 'dana@example.com',
      phone: '555 0100',
      location: 'Chicago',
      links: ['https://linkedin.com/in/dana', 'dana.dev'],
    },
    summary: 'Backend engineer focused on Go payments.',
    skills: [
      { name: 'Go', category: 'Languages', tags: [], weight: 1 },
      { name: 'SQL', category: 'parsed', tags: [], weight: 1 },
    ],
    experience: [
      {
        company: 'Acme',
        role: 'Engineer',
        start: 'Mar 2021',
        end: 'Present',
        current: true,
        bullets: [{ text: 'Built the Go ledger.', tags: [] }],
      },
    ],
    projects: [{ name: 'Tiny*CLI', link: 'github.com/dana/tiny', tags: ['Go'], bullets: [] }],
    education: [{ school: 'State U', degree: 'BS CS', start: '2014', end: '2018', details: '' }],
    certifications: ['CKA', { name: 'AWS SAA', issuer: 'AWS', date: '2023' }],
    awards: ['Hackathon winner'],
  };
}

afterEach(() => window.localStorage.clear());

describe('snapshots', () => {
  it('stores newest first and skips auto snapshots that change nothing', () => {
    addSnapshot('r1', { kind: 'save', title: 'A', mapping: base() }, new Date('2026-01-01'));
    addSnapshot('r1', { kind: 'save', title: 'A', mapping: base() }, new Date('2026-01-02'));
    addSnapshot(
      'r1',
      { kind: 'manual', label: 'Before tailoring', title: 'A', mapping: base() },
      new Date('2026-01-03'),
    );
    const list = listSnapshots('r1');
    expect(list.map((s) => s.label)).toEqual(['Before tailoring', 'Saved']);
  });

  it('caps history and trims auto snapshots first', () => {
    for (let i = 0; i < 3; i += 1) {
      addSnapshot(
        'r2',
        { kind: 'manual', title: `M${i}`, mapping: base() },
        new Date(2026, 0, i + 1),
      );
    }
    for (let i = 0; i < 20; i += 1) {
      addSnapshot(
        'r2',
        { kind: 'save', title: `S${i}`, mapping: base() },
        new Date(2026, 1, i + 1),
      );
    }
    const list = listSnapshots('r2');
    expect(list.length).toBeLessThanOrEqual(MAX_SNAPSHOTS);
    expect(list.filter((s) => s.kind === 'manual')).toHaveLength(3);
  });

  it('renames (pinning it as manual) and deletes', () => {
    const [saved] = addSnapshot('r3', { kind: 'save', title: 'A', mapping: base() });
    renameSnapshot('r3', saved!.id, 'Good version');
    expect(listSnapshots('r3')[0]).toMatchObject({ label: 'Good version', kind: 'manual' });
    expect(deleteSnapshot('r3', saved!.id)).toEqual([]);
  });

  it('round-trips a draft and survives corrupt storage', () => {
    writeDraft('r4', { savedAt: 'x', baseUpdatedAt: 'y', title: 'T', mapping: base() });
    expect(readDraft('r4')?.title).toBe('T');
    clearDraft('r4');
    expect(readDraft('r4')).toBeNull();
    window.localStorage.setItem('jobs.resume.history.v1.bad', '{nope');
    expect(listSnapshots('bad')).toEqual([]);
  });

  it('reports when browser quota prevents saving a recovery draft', () => {
    const runtime = createTestRuntime();
    installStorageWriteMonitor(runtime);
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      writeDraft('r4', { savedAt: 'x', baseUpdatedAt: 'y', title: 'Unsaved', mapping: base() });
      expect(getLastStorageWriteFailure(runtime)).toEqual({
        key: 'jobs.resume.draft.v1.r4',
        reason: 'quota',
      });
    } finally {
      write.mockRestore();
      resetStorageWriteFailuresForTests(runtime, true);
    }
  });

  it('recognizes an on-device snapshot as the same copy after JSONB reorders fields', () => {
    const [local] = addSnapshot('r5', { kind: 'manual', title: 'Same', mapping: base() });
    const reordered = Object.fromEntries(Object.entries(local!.mapping).reverse()) as ResumeMapping;
    const fetched = { ...local!, id: 'cloud-copy', source: 'cloud' as const, mapping: reordered };
    expect(mergeSnapshots([fetched], [local!])).toEqual([fetched]);
  });
});

describe('diffResumes', () => {
  it('describes changes section by section', () => {
    const before = { title: 'Backend', mapping: base() };
    const next = base();
    next.summary = 'Payments engineer.';
    next.skills = [...next.skills, { name: 'Kafka', category: '', tags: [], weight: 1 }];
    next.experience[0]!.bullets = [
      { text: 'Built the Go ledger for 3M accounts.', tags: [] },
      { text: 'Mentored 4 engineers.', tags: [] },
    ];
    next.templateId = 'modern';
    const changes = diffResumes(before, { title: 'Backend v2', mapping: next });
    expect(Object.fromEntries(changes.map((c) => [c.section, c.detail]))).toEqual({
      title: '“Backend” → “Backend v2”',
      summary: 'Rewritten',
      skills: '+ Kafka',
      experience: '1 bullet edited, 1 bullet added',
      design: 'Template or layout changed',
    });
    expect(diffResumes(before, before)).toEqual([]);
  });
});

describe('find & replace', () => {
  it('finds case-insensitively and replaces across sections', () => {
    expect(findInResume(base(), 'go').map((h) => h.fieldPath)).toEqual(
      expect.arrayContaining(['summary', 'skills.0.name', 'experience.0.bullets.0.text']),
    );
    const { mapping, count } = replaceInResume(base(), 'Go', 'Golang', {
      wholeWord: true,
      caseSensitive: true,
    });
    expect(count).toBe(3);
    expect(mapping.summary).toBe('Backend engineer focused on Golang payments.');
    expect(mapping.skills[0]!.name).toBe('Golang');
  });

  it('treats the query as plain text, never a regex', () => {
    const m = base();
    m.summary = 'Uses C++ and (parens).';
    expect(replaceInResume(m, 'C++', 'Rust').mapping.summary).toBe('Uses Rust and (parens).');
    expect(findInResume(m, '.*')).toEqual([]);
  });

  it('can replace a single field only', () => {
    const { mapping, count } = replaceInResume(base(), 'Go', 'Rust', {}, 'summary');
    expect(count).toBe(1);
    expect(mapping.skills[0]!.name).toBe('Go');
  });
});

describe('portable exports', () => {
  it('writes Markdown in section order, escaping and linking', () => {
    const md = resumeMarkdown(base());
    expect(md).toMatch(/^# Dana Rivers\n/);
    expect(md).toContain('[dana@example.com](mailto:dana@example.com)');
    expect(md).toContain('[dana.dev](https://dana.dev)');
    expect(md).toContain('### Engineer — Acme\n*Mar 2021 – Present*');
    expect(md).toContain('### [Tiny\\*CLI](https://github.com/dana/tiny)');
    expect(md).toContain('- CKA\n- AWS SAA — AWS, 2023');
    expect(md.indexOf('## Summary')).toBeLessThan(md.indexOf('## Experience'));
  });

  it('omits hidden sections', () => {
    const m = base();
    m.presentation = { hiddenSections: ['awards'] };
    expect(resumeMarkdown(m)).not.toContain('Awards');
  });

  it('writes the JSON Resume schema', () => {
    const json = jsonResume(base()) as Record<string, any>;
    expect(json.basics).toMatchObject({
      name: 'Dana Rivers',
      label: 'Engineer',
      url: 'https://dana.dev',
      profiles: [{ network: 'LinkedIn', url: 'https://linkedin.com/in/dana' }],
    });
    expect(json.work[0]).toEqual({
      name: 'Acme',
      position: 'Engineer',
      startDate: '2021-03',
      highlights: ['Built the Go ledger.'],
    });
    expect(json.skills).toEqual([
      { name: 'Languages', keywords: ['Go'] },
      { name: 'Skills', keywords: ['SQL'] },
    ]);
    expect(json.certificates).toHaveLength(2);
  });

  it('normalizes dates and file names', () => {
    expect(isoResumeDate('Sept 2020')).toBe('2020-09');
    expect(isoResumeDate('3/2021')).toBe('2021-03');
    expect(isoResumeDate('Present')).toBeUndefined();
    expect(resumeFileStem('  Ahmed — Backend (2026)  ')).toBe('Ahmed-Backend-2026');
    expect(resumeFileStem('///')).toBe('resume');
  });
});
