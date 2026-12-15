import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillTnTucLog, planTnTucLogOverlay } from './tn-tuc-log';

const { available, bytes: TEMPLATE } = testTemplate('tn-tuc-log.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Nashville, TN - acme.com',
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
  return { weekEnding, entries: rows, deficient: rows.length < 3 };
}

describe('planTnTucLogOverlay', () => {
  it('places the claimant name and never touches the SSN blank', () => {
    const plan = planTnTucLogOverlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    const name = plan.find((r) => r.text === 'Ada B. Lovelace');
    expect(name).toBeDefined();
    expect(name?.page).toBe(0);
    // No coordinate for this run sits anywhere near the "Last (4) SSN" blank
    // (x323.5-458, y~384.5) — the plan simply never emits an SSN run at all.
    expect(
      plan.some((r) => r.x > 300 && r.x < 470 && r.y > 370 && r.y < 390 && r.text !== name?.text),
    ).toBe(false);
  });

  it('omits the name run when the claimant has no name at all', () => {
    const plan = planTnTucLogOverlay({ firstName: '', middleInitial: '', lastName: '' }, [
      week('2026-07-25', [row('a1')]),
    ]);
    expect(plan.some((r) => r.x === 66 && r.y === 375)).toBe(false);
  });

  it('prints the week-beginning Sunday and week-ending Saturday from the block weekEnding', () => {
    const plan = planTnTucLogOverlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    const start = plan.find((r) => r.x === 192 && r.y === 399);
    const end = plan.find((r) => r.x === 392 && r.y === 399);
    expect(start?.text).toBe('07/19/2026'); // Sunday before the 07/25/2026 Saturday
    expect(end?.text).toBe('07/25/2026');
    expect(start?.align).toBe('center');
    expect(end?.align).toBe('center');
  });

  it('lands each column in its measured box on the first table row', () => {
    const plan = planTnTucLogOverlay(CLAIMANT, [
      week('2026-07-25', [row('a1', { contactDate: '2026-07-21', methodOfContact: 'Email' })]),
    ]);

    const date = plan.find((r) => r.text === '7/21');
    expect(date?.x).toBe(30);
    expect(date?.width).toBe(60);
    expect(date?.y).toBe(463); // ROWS[0].top (459) + 4
    expect(date?.align).toBe('center');

    const business = plan.find((r) => r.text.includes('Acme Corp'));
    expect(business?.text).toBe('Acme Corp, Nashville, TN - acme.com');
    expect(business?.x).toBe(90);
    expect(business?.width).toBe(125);
    expect(business?.y).toBe(468);
    expect(business?.height).toBe(59);
    expect(business?.wrap).toBe(true);
    expect(business?.maxLines).toBe(3);

    const method = plan.find((r) => r.text === 'Email');
    expect(method?.x).toBe(329);
    expect(method?.width).toBe(63);

    const job = plan.find((r) => r.text === 'Frontend Engineer');
    expect(job?.x).toBe(392);
    expect(job?.width).toBe(85);
    expect(job?.wrap).toBe(true);
    expect(job?.maxLines).toBe(2);

    // The Results column is wide/tall enough here to use the fuller phrasing.
    const result = plan.find((r) => r.text === 'Application submitted');
    expect(result).toBeDefined();
    expect(result?.x).toBe(477);
    expect(result?.width).toBe(95);
    expect(result?.wrap).toBe(true);
    expect(plan.some((r) => r.text === 'Applied')).toBe(false);
  });

  it('places the second and third rows in their own measured (non-uniform) row bands', () => {
    const plan = planTnTucLogOverlay(CLAIMANT, [
      week('2026-07-25', [
        row('a1', { contactDate: '2026-07-20' }),
        row('a2', { contactDate: '2026-07-22' }),
        row('a3', { contactDate: '2026-07-24' }),
      ]),
    ]);
    const dates = plan
      .filter((r) => r.width === 60 && r.align === 'center')
      .sort((a, b) => a.y - b.y);
    expect(dates).toHaveLength(3);
    expect(dates.map((r) => r.text)).toEqual(['7/20', '7/22', '7/24']);
    // Row 1 is measurably taller than rows 2-3 in the source document, so its
    // business zone sits further from the row's own top edge.
    const businesses = plan.filter((r) => r.text.includes('Acme Corp')).sort((a, b) => a.y - b.y);
    expect(businesses.map((r) => r.y)).toEqual([468, 567, 659]);
    expect(businesses.map((r) => r.height)).toEqual([59, 49, 48]);
  });

  it('prints personContacted only in the "Name" sub-zone, never Title or Phone Number', () => {
    const withPerson = planTnTucLogOverlay(CLAIMANT, [
      week('2026-07-25', [row('a1', { personContacted: 'J. Smith, Recruiter' })]),
    ]);
    const person = withPerson.find((r) => r.text === 'J. Smith, Recruiter');
    expect(person?.x).toBe(215);
    expect(person?.width).toBe(114);
    expect(person?.y).toBe(468);
    expect(person?.height).toBe(27);

    const blank = planTnTucLogOverlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    expect(blank.some((r) => r.x === 215)).toBe(false);
  });

  it('leaves the "Email or Web Address" sub-zone blank (no distinct field for it)', () => {
    const plan = planTnTucLogOverlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    // Zone B of column 2 (below the "Email or Web Address" label) starts at
    // y=534 on row 1 — nothing should ever be planted there.
    expect(plan.some((r) => r.x === 90 && r.y >= 530)).toBe(false);
  });

  it('spills a 4th weekly contact onto row 0 of a second page copy with the same week header', () => {
    const rows = Array.from({ length: 4 }, (_, i) =>
      row(`r${i}`, { contactDate: `2026-07-2${i}` }),
    );
    const plan = planTnTucLogOverlay(CLAIMANT, [week('2026-07-25', rows)]);

    const dateRuns = plan.filter((r) => r.width === 60 && r.align === 'center');
    expect(dateRuns).toHaveLength(4);
    expect(dateRuns.filter((r) => r.page === 0)).toHaveLength(3);
    expect(dateRuns.filter((r) => r.page === 1)).toHaveLength(1);

    const secondPageRowIndex0 = dateRuns.find((r) => r.page === 1);
    expect(secondPageRowIndex0?.y).toBe(463); // reuses row 0's top edge

    // Both pages repeat the SAME week-ending header — a legal record must
    // never show overflow rows under a different week's date.
    const weekEnds = plan.filter((r) => r.x === 392 && r.y === 399);
    expect(weekEnds).toHaveLength(2);
    expect(weekEnds.every((r) => r.text === '07/25/2026')).toBe(true);
  });

  it('gives two separate 1-row weeks their own page, each with its own week header', () => {
    const plan = planTnTucLogOverlay(CLAIMANT, [
      week('2026-07-11', [row('w1', { contactDate: '2026-07-09' })]),
      week('2026-07-18', [row('w2', { contactDate: '2026-07-16' })]),
    ]);
    const weekEnds = plan.filter((r) => r.x === 392 && r.y === 399).sort((a, b) => a.page - b.page);
    expect(weekEnds.map((r) => r.text)).toEqual(['07/11/2026', '07/18/2026']);
    expect(weekEnds.map((r) => r.page)).toEqual([0, 1]);
  });

  it('never overflows a narrow column: long values are recorded in full, bounded by the measured width', () => {
    const long = row('long', {
      employerName: 'The Extremely Long Company Name Of Middle Tennessee Incorporated LLC',
      typeOfWork: 'Senior Staff Software Engineer, Platform Infrastructure Team',
    });
    const plan = planTnTucLogOverlay(CLAIMANT, [week('2026-07-25', [long])]);
    const business = plan.find((r) => r.text.startsWith('The Extremely Long'))!;
    expect(business.text).toContain(long.employerName);
    expect(business.width).toBe(125);

    const job = plan.find((r) => r.text === long.typeOfWork)!;
    expect(job.width).toBe(85);
    expect(job.wrap).toBe(true);
  });
});

describe('fillTnTucLog (smoke)', () => {
  pdfIt('produces a loadable, single-page PDF with zero AcroForm fields for one week', async () => {
    const bytes = await fillTnTucLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a1')])], {
      flatten: false,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt(
    'produces exactly 2x the single-copy pages when a week overflows into a second copy',
    async () => {
      const single = await fillTnTucLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a1')])], {
        flatten: false,
      });
      const singleDoc = await PDFDocument.load(single);

      const rows = Array.from({ length: 4 }, (_, i) => row(`r${i}`));
      const overflow = await fillTnTucLog(TEMPLATE, CLAIMANT, [week('2026-07-25', rows)], {
        flatten: false,
      });
      const overflowDoc = await PDFDocument.load(overflow);

      expect(overflowDoc.getPageCount()).toBe(singleDoc.getPageCount() * 2);
      expect(overflowDoc.getForm().getFields()).toHaveLength(0);
    },
  );

  pdfIt('accepts opts.flatten as a no-op (there is nothing to flatten)', async () => {
    const bytes = await fillTnTucLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a1')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(1);
  });
});
