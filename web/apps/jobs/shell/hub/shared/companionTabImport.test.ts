import { describe, expect, it } from 'vitest';
import {
  companionCanImportTabs,
  importPayload,
  parseJobTabs,
  parseTabImportResult,
  parseTabScan,
  pickedByDefault,
  tabImportSummary,
} from './companionTabImport';

const CAPS = ['openJob', 'listJobTabs', 'scanTabJobs', 'importJobs'];

describe('companionCanImportTabs', () => {
  it('needs an installed, connected Companion that announced all three commands', () => {
    expect(companionCanImportTabs({ installed: true, connected: true, capabilities: CAPS })).toBe(
      true,
    );
    expect(companionCanImportTabs({ installed: true, connected: false, capabilities: CAPS })).toBe(
      false,
    );
    expect(companionCanImportTabs({ installed: false, connected: true, capabilities: CAPS })).toBe(
      false,
    );
    expect(
      companionCanImportTabs({
        installed: true,
        connected: true,
        capabilities: ['listJobTabs', 'scanTabJobs'],
      }),
    ).toBe(false);
    expect(companionCanImportTabs({ installed: true, connected: true })).toBe(false);
  });
});

describe('parseJobTabs', () => {
  it('keeps well-formed tabs, drops bad ids and duplicates, and bounds the list', () => {
    const tabs = parseJobTabs({
      ok: true,
      bridgeId: 'ext',
      tabs: [
        { id: 4, title: '  Jobs   at Acme ', host: 'acme.com' },
        { id: 4, title: 'duplicate', host: 'acme.com' },
        { id: '5', title: 'string id', host: 'x.com' },
        { id: 6, title: 'no host' },
        { id: 7, host: 'lever.co' },
        null,
      ],
    });
    expect(tabs).toEqual([
      { id: 4, title: 'Jobs at Acme', host: 'acme.com' },
      { id: 7, title: 'lever.co', host: 'lever.co' },
    ]);
    const many = Array.from({ length: 30 }, (_, id) => ({ id, title: 't', host: 'h.com' }));
    expect(parseJobTabs({ tabs: many })).toHaveLength(20);
    expect(parseJobTabs({ tabs: 'nope' })).toEqual([]);
    expect(parseJobTabs(null)).toEqual([]);
  });
});

describe('parseTabScan', () => {
  it('keeps jobs with a safe link and a title, and matches keyed to those jobs', () => {
    const scan = parseTabScan({
      tab: { id: 4, host: 'boards.greenhouse.io' },
      jobs: [
        {
          key: 'a',
          canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
          title: 'Backend Engineer',
          company: 'Acme',
          location: 'Remote',
          description: 'Build things',
        },
        { key: 'b', canonicalUrl: 'javascript:alert(1)', title: 'Bad link' },
        { key: 'c', canonicalUrl: 'https://acme.com/jobs/3', title: '' },
        { canonicalUrl: 'https://acme.com/jobs/4', title: 'No key' },
        { key: 'a', canonicalUrl: 'https://acme.com/jobs/5', title: 'Duplicate key' },
      ],
      matches: [
        { key: 'a', matched: true, confidence: 'high', catalogJobId: 'cat-1', status: 'saved' },
        { key: 'b', matched: true, confidence: 'high', status: 'untracked' },
        { key: 'https://acme.com/jobs/4', matched: 'yes', status: 7 },
      ],
    });
    expect(scan.host).toBe('boards.greenhouse.io');
    expect(scan.jobs).toEqual([
      {
        key: 'a',
        canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        url: 'https://boards.greenhouse.io/acme/jobs/1',
        ats: 'generic',
        externalId: '',
        title: 'Backend Engineer',
        company: 'Acme',
        location: 'Remote',
        description: 'Build things',
      },
      {
        key: 'https://acme.com/jobs/4',
        canonicalUrl: 'https://acme.com/jobs/4',
        url: 'https://acme.com/jobs/4',
        ats: 'generic',
        externalId: '',
        title: 'No key',
        company: '',
        location: '',
      },
    ]);
    expect([...scan.matches.values()]).toEqual([
      { key: 'a', matched: true, confidence: 'high', catalogJobId: 'cat-1', status: 'saved' },
      {
        key: 'https://acme.com/jobs/4',
        matched: false,
        confidence: 'none',
        status: 'untracked',
      },
    ]);
  });

  it('caps the preview at 200 jobs and bounds long text', () => {
    const jobs = Array.from({ length: 250 }, (_, i) => ({
      key: `k${i}`,
      canonicalUrl: `https://acme.com/jobs/${i}`,
      title: 'x'.repeat(400),
    }));
    const scan = parseTabScan({ jobs });
    expect(scan.jobs).toHaveLength(200);
    expect(scan.jobs[0]?.title).toHaveLength(260);
    expect(parseTabScan(undefined)).toEqual({ host: '', jobs: [], matches: new Map() });
  });
});

describe('import helpers', () => {
  const scan = parseTabScan({
    jobs: [
      { key: 'a', canonicalUrl: 'https://acme.com/jobs/1', title: 'One' },
      { key: 'b', canonicalUrl: 'https://acme.com/jobs/2', title: 'Two', catalogJobId: 'own' },
      { key: 'c', canonicalUrl: 'https://acme.com/jobs/3', title: 'Three' },
    ],
    matches: [
      { key: 'a', matched: true, confidence: 'medium', catalogJobId: 'cat-a', status: 'untracked' },
      { key: 'b', matched: false, confidence: 'none', status: 'applied' },
    ],
  });

  it('picks untracked jobs by default', () => {
    expect(pickedByDefault(scan.matches.get('a'))).toBe(true);
    expect(pickedByDefault(scan.matches.get('b'))).toBe(false);
    expect(pickedByDefault(scan.matches.get('c'))).toBe(true);
  });

  it('sends only the picked jobs, linked to the catalog posting each matched', () => {
    expect(importPayload(scan, new Set(['a', 'b']))).toEqual([
      expect.objectContaining({ key: 'a', title: 'One', catalogJobId: 'cat-a' }),
      expect.objectContaining({ key: 'b', title: 'Two', catalogJobId: 'own' }),
    ]);
    expect(importPayload(scan, new Set())).toEqual([]);
  });

  it('reads the import result defensively and summarises it', () => {
    const full = parseTabImportResult({
      ok: true,
      savedCount: 3,
      skipped: 1,
      remaining: 2.7,
      error: 'The offline queue is full. Let it sync, then import the rest.',
    });
    expect(full).toEqual({
      savedCount: 3,
      skipped: 1,
      remaining: 2,
      error: 'The offline queue is full. Let it sync, then import the rest.',
    });
    expect(tabImportSummary(full)).toEqual({
      message: 'Saved 3 jobs, skipped 1, 2 not saved yet.',
      tone: 'good',
    });
    expect(parseTabImportResult({ savedCount: -4, skipped: 'x' })).toEqual({
      savedCount: 0,
      skipped: 0,
      remaining: 0,
      error: null,
    });
    expect(tabImportSummary({ savedCount: 1, skipped: 0, remaining: 0, error: null }).message).toBe(
      'Saved 1 job.',
    );
    expect(
      tabImportSummary({ savedCount: 0, skipped: 0, remaining: 4, error: 'Queue full' }).tone,
    ).toBe('bad');
  });
});
