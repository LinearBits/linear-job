import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillNjWorkSearchRecord, planNjOverlay, type NjOverlayRun } from './nj-work-search-record';

const { available, bytes: TEMPLATE } = testTemplate('nj-work-search-record.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Newark, NJ - acme.com',
    personContacted: '',
    methodOfContact: 'Online',
    typeOfWork: 'Frontend Engineer',
    resultShort: 'Applied',
    resultLong: 'Application submitted',
    warnings: [],
    ...overrides,
  };
}

function week(weekEnding: string, rows: WorkSearchRow[]): WeekGroup {
  return { weekEnding, entries: rows, deficient: rows.length < 1 };
}

// Table geometry mirrored from the docblock, for asserting exact box placement.
const ROW_Y = [
  152.7, 181.9, 211.3, 240.6, 269.9, 299.2, 328.5, 357.8, 387.1, 416.4, 445.6, 475.1, 504.3, 533.5,
  563.0, 592.2, 621.5, 650.9, 680.1, 709.4, 738.8,
] as const;
const COL_X = [30.6, 76.5, 211.5, 266.6, 355.5, 432.0, 502.6, 581.4] as const;

describe('planNjOverlay', () => {
  it('places a single row in the correct column boxes on page 0', () => {
    const runs = planNjOverlay([week('2026-07-25', [row('a')])]);
    expect(runs).toHaveLength(7); // one run per of the 7 columns, no identity runs

    const [date, employer, method, person, position, applicationTaken, result] = runs as [
      NjOverlayRun,
      NjOverlayRun,
      NjOverlayRun,
      NjOverlayRun,
      NjOverlayRun,
      NjOverlayRun,
      NjOverlayRun,
    ];

    expect(date.page).toBe(0);
    expect(date.x).toBeCloseTo(COL_X[0]);
    expect(date.width).toBeCloseTo(COL_X[1] - COL_X[0]);
    expect(date.y).toBeCloseTo(ROW_Y[0]);
    expect(date.height).toBeCloseTo(ROW_Y[1] - ROW_Y[0]);
    expect(date.text).toBe('07/21/2026');

    expect(employer.x).toBeCloseTo(COL_X[1]);
    expect(employer.width).toBeCloseTo(COL_X[2] - COL_X[1]);
    expect(employer.text).toContain('Acme Corp');
    expect(employer.text).toContain('Newark, NJ - acme.com');

    expect(method.x).toBeCloseTo(COL_X[2]);
    expect(method.width).toBeCloseTo(COL_X[3] - COL_X[2]);
    expect(method.text).toBe('Online');

    expect(person.x).toBeCloseTo(COL_X[3]);
    expect(person.width).toBeCloseTo(COL_X[4] - COL_X[3]);
    expect(person.text).toBe('');

    expect(position.x).toBeCloseTo(COL_X[4]);
    expect(position.width).toBeCloseTo(COL_X[5] - COL_X[4]);
    expect(position.text).toBe('Frontend Engineer');

    expect(applicationTaken.x).toBeCloseTo(COL_X[5]);
    expect(applicationTaken.width).toBeCloseTo(COL_X[6] - COL_X[5]);
    expect(applicationTaken.text).toBe('Yes');

    expect(result.x).toBeCloseTo(COL_X[6]);
    expect(result.width).toBeCloseTo(COL_X[7] - COL_X[6]);
    expect(result.text).toBe('Application submitted');
  });

  it('never emits a claimant name, SSN, or signature run — the form has no such blanks', () => {
    const runs = planNjOverlay([week('2026-07-25', [row('a'), row('b')])]);
    // Exactly 7 columns per row, nothing extra for identity.
    expect(runs).toHaveLength(14);
    for (const run of runs) {
      expect(run.text).not.toContain(CLAIMANT.firstName);
      expect(run.text).not.toContain(CLAIMANT.lastName);
    }
  });

  it('marks "Was application taken?" Yes for every row regardless of outcome', () => {
    const runs = planNjOverlay([
      week('2026-07-25', [
        row('a', { resultShort: 'Applied', resultLong: 'Application submitted' }),
        row('b', { resultShort: 'Withdrawn', resultLong: 'Application withdrawn' }),
        row('c', { resultShort: 'Rejected', resultLong: 'Not selected' }),
      ]),
    ]);
    const applicationTakenRuns = runs.filter((r) => r.x === COL_X[5]);
    expect(applicationTakenRuns).toHaveLength(3);
    for (const run of applicationTakenRuns) expect(run.text).toBe('Yes');
  });

  it('rows land on consecutive row bands in order within one copy', () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      row(`r${i}`, { contactDate: `2026-07-${20 + i}` }),
    );
    const runs = planNjOverlay([week('2026-07-25', rows)]);
    const dateRuns = runs.filter((r) => r.x === COL_X[0]);
    expect(dateRuns).toHaveLength(5);
    dateRuns.forEach((run, i) => {
      expect(run.y).toBeCloseTo(ROW_Y[i]!);
      expect(run.height).toBeCloseTo(ROW_Y[i + 1]! - ROW_Y[i]!);
      expect(run.text).toBe(`07/${20 + i}/2026`);
    });
  });

  it('spills a >20-row week onto a second copy, restarting row 0 with the same box geometry', () => {
    const rows = Array.from({ length: 24 }, (_, i) => row(`r${i}`));
    const runs = planNjOverlay([week('2026-07-25', rows)]);

    const page0Dates = runs.filter((r) => r.page === 0 && r.x === COL_X[0]);
    const page1Dates = runs.filter((r) => r.page === 1 && r.x === COL_X[0]);
    expect(page0Dates).toHaveLength(20);
    expect(page1Dates).toHaveLength(4);
    // The second copy's first row reuses row-0 geometry, not a continuation offset.
    expect(page1Dates[0]?.y).toBeCloseTo(ROW_Y[0]);
    expect(page1Dates[0]?.height).toBeCloseTo(ROW_Y[1] - ROW_Y[0]);
  });

  it('yields no runs for an empty week (still one blank copy is produced by the painter)', () => {
    const runs = planNjOverlay([week('2026-07-25', [])]);
    expect(runs).toHaveLength(0);
  });

  it('every column box width matches the measured table geometry (fit budget for the shared overlay primitive)', () => {
    const runs = planNjOverlay([week('2026-07-25', [row('a')])]);
    const widths = runs.map((r) => r.width);
    const expected = [
      COL_X[1] - COL_X[0],
      COL_X[2] - COL_X[1],
      COL_X[3] - COL_X[2],
      COL_X[4] - COL_X[3],
      COL_X[5] - COL_X[4],
      COL_X[6] - COL_X[5],
      COL_X[7] - COL_X[6],
    ];
    widths.forEach((w, i) => expect(w).toBeCloseTo(expected[i]!));
  });
});

describe('fillNjWorkSearchRecord', () => {
  pdfIt('produces a loadable, field-free PDF with one page for a single-week fixture', async () => {
    const bytes = await fillNjWorkSearchRecord(
      TEMPLATE,
      CLAIMANT,
      [week('2026-07-25', [row('a'), row('b')])],
      { flatten: false },
    );
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt(
    'produces exactly 2x the single-copy page count when a week overflows the 20-row table',
    async () => {
      const rows = Array.from({ length: 24 }, (_, i) => row(`r${i}`));
      const bytes = await fillNjWorkSearchRecord(TEMPLATE, CLAIMANT, [week('2026-07-25', rows)], {
        flatten: false,
      });
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(2);
      expect(doc.getForm().getFields()).toHaveLength(0);
    },
  );

  pdfIt('accepts opts.flatten as a no-op (no fields exist to flatten either way)', async () => {
    const input = [week('2026-07-25', [row('a')])] as const;
    const flattened = await fillNjWorkSearchRecord(TEMPLATE, CLAIMANT, [...input], {
      flatten: true,
    });
    const unflattened = await fillNjWorkSearchRecord(TEMPLATE, CLAIMANT, [...input], {
      flatten: false,
    });
    expect((await PDFDocument.load(flattened)).getPageCount()).toBe(
      (await PDFDocument.load(unflattened)).getPageCount(),
    );
  });
});
