import { describe, expect, it } from 'vitest';
import {
  chunkIntoForms,
  copiesNeeded,
  fitText,
  layoutBlocks,
  splitClaimantName,
} from './formAdapter';
import type { WeekGroup, WorkSearchRow } from './workSearchEntries';

function row(id: string): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme',
    employerAddress: 'acme.com',
    personContacted: '',
    methodOfContact: 'Online',
    typeOfWork: 'Engineer',
    resultShort: 'Applied',
    resultLong: 'Application submitted',
    warnings: [],
  };
}

function week(weekEnding: string, count: number): WeekGroup {
  return {
    weekEnding,
    entries: Array.from({ length: count }, (_, i) => ({
      ...row(`${weekEnding}-${i}`),
      weekEnding,
    })),
    deficient: false,
  };
}

describe('splitClaimantName', () => {
  it('splits first / MI / last, keeping only a single-char initial', () => {
    expect(splitClaimantName('Ada Byron Lovelace')).toEqual({
      firstName: 'Ada',
      middleInitial: 'B',
      lastName: 'Lovelace',
    });
    expect(splitClaimantName('Ada Lovelace')).toEqual({
      firstName: 'Ada',
      middleInitial: '',
      lastName: 'Lovelace',
    });
    expect(splitClaimantName('Prince')).toEqual({
      firstName: 'Prince',
      middleInitial: '',
      lastName: '',
    });
    expect(splitClaimantName('  ')).toEqual({ firstName: '', middleInitial: '', lastName: '' });
  });
});

describe('fitText', () => {
  const measure = (s: string, size: number) => s.length * size; // 1pt per char per size unit

  it('keeps text at max size when it fits', () => {
    expect(fitText('abc', 100, measure)).toEqual({ text: 'abc', fontSize: 9 });
  });

  it('shrinks in half-point steps before truncating', () => {
    // 10 chars: 90pt at 9 > 80, 80pt at 8 fits.
    expect(fitText('abcdefghij', 80, measure)).toEqual({ text: 'abcdefghij', fontSize: 8 });
  });

  it('hard-truncates with an ellipsis at the minimum size', () => {
    const fitted = fitText('abcdefghijklmnop', 30, measure);
    expect(fitted.fontSize).toBe(6);
    expect(fitted.text.endsWith('…')).toBe(true);
    expect(measure(fitted.text, 6)).toBeLessThanOrEqual(30);
  });

  it('passes empty input through untouched', () => {
    expect(fitText('   ', 50, measure)).toEqual({ text: '', fontSize: 9 });
  });
});

describe('layoutBlocks / chunkIntoForms', () => {
  it('spills an 8-entry week into two blocks with the SAME week-ending date', () => {
    const blocks = layoutBlocks([week('2026-07-25', 8)], 5);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.weekEnding).toBe('2026-07-25');
    expect(blocks[1]?.weekEnding).toBe('2026-07-25');
    expect(blocks[0]?.rows).toHaveLength(5);
    expect(blocks[1]?.rows).toHaveLength(3);
  });

  it('keeps one empty block for an empty week', () => {
    const blocks = layoutBlocks([week('2026-07-25', 0)], 5);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.rows).toHaveLength(0);
  });

  it('packs blocks into copies of six, allowing a week to straddle a copy boundary', () => {
    const weeks = [
      ...Array.from({ length: 5 }, (_, i) =>
        week(`2026-06-${String(6 + i * 7).padStart(2, '0')}`, 2),
      ),
      week('2026-07-11', 8), // two blocks: the second lands on copy 2
    ];
    const chunks = chunkIntoForms(layoutBlocks(weeks, 5), 6);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(6);
    expect(chunks[1]).toHaveLength(1);
    expect(chunks[0]?.[5]?.weekEnding).toBe('2026-07-11');
    expect(chunks[1]?.[0]?.weekEnding).toBe('2026-07-11');
  });

  it('drops the empty block when the template prints no week-ending date', () => {
    const blocks = layoutBlocks([week('2026-07-25', 0)], 5, { keepEmptyWeeks: false });
    expect(blocks).toEqual([]);
  });

  it('computes copies for the preview', () => {
    const adapter = { weeksPerCopy: 6, rowsPerWeek: 5, printsWeekEnding: true };
    expect(copiesNeeded([week('2026-07-25', 3)], adapter)).toBe(1);
    const seven = Array.from({ length: 7 }, (_, i) =>
      week(`2026-0${i < 4 ? 6 : 7}-0${(i % 4) + 1}`, 1),
    );
    expect(copiesNeeded(seven, adapter)).toBe(2);
  });

  it('does not bill a copy per empty week on a form with no week-ending field', () => {
    // Arizona shape: one week block per copy, 14 rows per block. A 4-week range
    // holding a single tracked activity is ONE copy, not four blank-but-one.
    const weeks = [
      week('2026-07-04', 1),
      week('2026-07-11', 0),
      week('2026-07-18', 0),
      week('2026-07-25', 0),
    ];
    expect(copiesNeeded(weeks, { weeksPerCopy: 1, rowsPerWeek: 14, printsWeekEnding: false })).toBe(
      1,
    );
    // A form that DOES label each week still gets a blank block to hand-write on.
    expect(copiesNeeded(weeks, { weeksPerCopy: 1, rowsPerWeek: 14, printsWeekEnding: true })).toBe(
      4,
    );
  });
});
