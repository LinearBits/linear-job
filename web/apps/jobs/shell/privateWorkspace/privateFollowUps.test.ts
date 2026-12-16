import { describe, expect, it } from 'vitest';
import {
  applicationsFromSheet,
  changeFollowUp,
  privateItems,
  type PrivateState,
} from './privateFollowUps';
import type { Sheet } from './TrackerBook';

const today = '2026-03-07';
const cells = (row: Record<string, string>) =>
  Object.fromEntries(Object.entries(row).map(([col, text]) => [col, { text }]));
function sheet(...rows: Record<string, string>[]): Sheet {
  const header = cells({
    A: 'Organization',
    B: 'Role',
    C: 'Type',
    D: 'Stage',
    E: 'Review date',
    F: 'Contact',
    G: 'Next step',
    K: 'Priority',
    Q: 'Applied on',
  });
  return {
    name: 'Applications',
    dates: new Set(['E', 'Q']),
    choices: {},
    rows: {
      5: header,
      ...Object.fromEntries(
        rows.map((row, i) => [i + 6, cells({ A: 'Example', B: 'Role', D: 'New', ...row })]),
      ),
    },
  };
}
const start = (s: Sheet): PrivateState => ({
  version: 1,
  applications: applicationsFromSheet(s, [], today),
  changes: [],
});

describe('private review scheduling', () => {
  it('preserves explicit dates, schedules undated leads once, and excludes closed applications', () => {
    const state = start(
      sheet(
        { D: 'Closed', E: '2024-04-01' },
        { D: 'Verify' },
        { D: 'Waiting' },
        { D: 'Offer' },
        { D: 'Interview' },
        { D: 'Applied', Q: '2026-03-01' },
        { D: 'Applied', C: 'Contract', Q: '2026-03-01' },
        { D: 'Applied', K: 'First' },
        { D: 'Applied', C: 'Part-time' },
        { E: '2026-04-23', K: 'Follow-up' },
      ),
    );
    const items = privateItems(state.applications, today);
    expect(items.map((x) => [x.row, x.due])).toEqual([
      [12, '2026-03-04'],
      [7, today],
      [9, '2026-03-08'],
      [10, '2026-03-08'],
      [11, '2026-03-08'],
      [8, '2026-03-10'],
      [13, '2026-03-10'],
      [14, '2026-03-10'],
      [15, '2026-04-23'],
    ]);
    expect(items.filter((x) => x.timing === 'overdue')).toHaveLength(1);
    expect(
      privateItems(state.applications, '2026-03-09').filter((x) => x.timing === 'overdue'),
    ).toHaveLength(5);
    expect(() => changeFollowUp(state, 6, { kind: 'done' }, today)).toThrow();
  });

  it('retains independent histories for duplicate roles through snooze, outreach, done and reopening', () => {
    const first = start(sheet({ G: 'Call' }, { G: 'Call' }));
    const snoozed = changeFollowUp(first, 6, { kind: 'snooze' }, today);
    const called = changeFollowUp(snoozed, 6, { kind: 'outreach' }, '2026-03-10');
    const done = changeFollowUp(called, 6, { kind: 'done' }, '2026-03-15');
    expect(done.applications[0]?.history).toEqual([
      { kind: 'snooze', on: today, due: '2026-03-10' },
      { kind: 'outreach', on: '2026-03-10', due: '2026-03-15' },
      { kind: 'done', on: '2026-03-15' },
    ]);
    expect(done.applications[1]).toEqual(first.applications[1]);
    expect(privateItems(done.applications, '2026-03-18').map((x) => x.timing)).toEqual([
      'overdue',
      'done',
    ]);
    const fromEditor = (edit: Record<string, string>) =>
      applicationsFromSheet(
        sheet({ ...done.applications[0]!.cells, ...edit }),
        done.applications,
        '2026-03-18',
      )[0]!;
    expect(fromEditor({ F: 'New contact' }).cells.E).toBe('');
    expect(fromEditor({ G: 'Check reply' }).cells.E).toBe('2026-03-18');
    expect(fromEditor({ D: 'Interview' }).cells.E).toBe('2026-03-19');
    const scheduled = changeFollowUp(
      done,
      6,
      { kind: 'schedule', due: '2026-03-27', nextStep: 'Check status' },
      '2026-03-18',
    );
    expect(scheduled.applications[0]?.cells).toMatchObject({ E: '2026-03-27', G: 'Check status' });
    const closed = changeFollowUp(scheduled, 6, { kind: 'close' }, '2026-03-19');
    expect(privateItems(closed.applications, '2026-03-28')).toHaveLength(1);
    const reopened = applicationsFromSheet(
      sheet({ D: 'Waiting' }),
      closed.applications,
      '2026-03-28',
    );
    expect(reopened[0]?.history?.at(-1)).toEqual({
      kind: 'reopen',
      on: '2026-03-28',
      due: '2026-03-31',
    });
    expect(() =>
      changeFollowUp(done, 6, { kind: 'schedule', due: '2026-02-29', nextStep: '' }, today),
    ).toThrow();
  });
});
