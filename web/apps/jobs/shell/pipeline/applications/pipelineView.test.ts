import { describe, expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { filterPipelineRows, pipelineDate, pipelinePage, pipelinePageSize } from './pipelineView';
import { sortApplications } from './PipelineTable';

const rows = [
  {
    id: 'a',
    status: 'applied',
    notes: 'Imported from AIApply.',
    appliedAt: '2026-11-01T12:00:00Z',
    updatedAt: '2026-11-02T12:00:00Z',
  },
  {
    id: 'b',
    status: 'rejected',
    notes: '',
    appliedAt: '2026-11-10T12:00:00Z',
    updatedAt: '2026-11-02T12:00:00Z',
  },
  {
    id: 'c',
    status: 'withdrawn',
    notes: 'Followed up',
    appliedAt: null,
    updatedAt: '2026-11-02T12:00:00Z',
  },
] as Application[];
const mail = new Map([
  [
    'a',
    {
      applicationId: 'a',
      threads: 1,
      unread: 1,
      lastDirection: 'inbound' as const,
      lastMessageAt: '',
      latestThreadId: 't1',
    },
  ],
  [
    'b',
    {
      applicationId: 'b',
      threads: 1,
      unread: 0,
      lastDirection: 'outbound' as const,
      lastMessageAt: '',
      latestThreadId: 't2',
    },
  ],
]);
const ids = (query: string) =>
  filterPipelineRows(rows, new URLSearchParams(query), mail).map((row) => row.id);

describe('Pipeline view', () => {
  it('normalizes unsafe pagination inputs and supported sizes', () => {
    for (const raw of [null, '-1', '1.5', 'Infinity', '9007199254740992', 'no'])
      expect(pipelinePage(raw)).toBe(1);
    expect(pipelinePage('20')).toBe(20);
    expect(pipelinePageSize('50')).toBe(50);
    expect(pipelinePageSize('999999')).toBe(25);
  });
  it('ignores impossible or malformed dates without throwing', () => {
    for (const raw of ['2026-99-99', '2026-02-30', 'bad', null]) expect(pipelineDate(raw)).toBe('');
    expect(pipelineDate('2026-11-01')).toBe('2026-11-01');
  });
  it('combines source, notes, outcome and inclusive applied-date boundaries', () => {
    expect(ids('notes=yes&source=aiapply&from=2026-11-01&to=2026-11-01')).toEqual(['a']);
    expect(ids('notes=no&outcome=rejected')).toEqual(['b']);
    expect(ids('outcome=withdrawn')).toEqual(['c']);
    expect(ids('from=2026-11-01')).toEqual(['a', 'b']);
    expect(ids('from=2026-12-01&to=2026-11-01')).toEqual([]);
  });
  it('files an application under the local day it was sent, not the UTC one', () => {
    const lateEvening = new Date(2026, 10, 17, 23, 30).toISOString();
    const earlyMorning = new Date(2026, 10, 18, 0, 30).toISOString();
    const local = [
      { ...rows[0]!, id: 'late', appliedAt: lateEvening },
      { ...rows[0]!, id: 'early', appliedAt: earlyMorning },
    ] as Application[];
    const day = (query: string) =>
      filterPipelineRows(local, new URLSearchParams(query), mail).map((row) => row.id);
    expect(day('from=2026-11-17&to=2026-11-17')).toEqual(['late']);
    expect(day('from=2026-11-18&to=2026-11-18')).toEqual(['early']);
  });
  it('distinguishes unread, employer-last and waiting mail without inventing activity', () => {
    expect(ids('mail=unread')).toEqual(['a']);
    expect(ids('mail=reply')).toEqual(['a']);
    expect(ids('mail=waiting')).toEqual(['b']);
  });
  it('sorts applied dates with missing dates last and stable ties', () => {
    expect(sortApplications(rows, { key: 'applied', dir: 'desc' }).map((r) => r.id)).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(sortApplications(rows, { key: 'applied', dir: 'asc' }).map((r) => r.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(
      sortApplications([...rows].reverse(), { key: 'updated', dir: 'desc' }).map((r) => r.id),
    ).toEqual(['a', 'b', 'c']);
  });
});
