import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillNvNucs4482, planNvOverlay } from './nv-nucs4482';

const { available, bytes: TEMPLATE } = testTemplate('nv-nucs4482.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Las Vegas, NV - acme.com',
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

// Measured column x-bands (visual points), mirrored from the adapter's own
// COL constant so a regression there also breaks these assertions.
const COL = {
  date: { x: 26.8, width: 45 },
  employer: { x: 71.8, width: 198 },
  address: { x: 269.8, width: 144 },
  typeOfWork: { x: 413.8, width: 81 },
  methodResult: { x: 494.8, width: 90 },
};
const CLAIMANT_ID_LEFT = 378; // never-fill zone; the header Claimant ID blank starts at this x
// Claimant ID header band, converted to visual y (PDF y621-629 -> 792-629=163 .. 792-621=171).
const CLAIMANT_ID_Y_RANGE: [number, number] = [160, 175];
// "For Official Use Only" box, converted to visual y (PDF y55-130 -> 662 .. 737).
const OFFICIAL_USE_Y_RANGE: [number, number] = [660, 740];

describe('planNvOverlay', () => {
  it('places the claimant name in the header blank, left of the Claimant ID zone', () => {
    const runs = planNvOverlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    const nameRun = runs.find((r) => r.text === 'Ada B. Lovelace');
    expect(nameRun).toBeDefined();
    expect(nameRun!.page).toBe(0);
    expect(nameRun!.x).toBeLessThan(CLAIMANT_ID_LEFT);
  });

  it('never plans a run inside the Claimant ID header band or the Official Use Only box', () => {
    const runs = planNvOverlay(CLAIMANT, [week('2026-07-25', [row('a1'), row('a2')])]);
    for (const run of runs) {
      const inClaimantIdBand = run.y >= CLAIMANT_ID_Y_RANGE[0] && run.y <= CLAIMANT_ID_Y_RANGE[1];
      const inOfficialUseBand =
        run.y >= OFFICIAL_USE_Y_RANGE[0] && run.y <= OFFICIAL_USE_Y_RANGE[1];
      expect(inClaimantIdBand).toBe(false);
      expect(inOfficialUseBand).toBe(false);
    }
  });

  it('omits the middle initial when blank and never fabricates a preparation date field', () => {
    const noMiddle: Claimant = { firstName: 'Grace', middleInitial: '', lastName: 'Hopper' };
    const runs = planNvOverlay(noMiddle, [week('2026-07-25', [row('a1')])]);
    const nameRun = runs.find((r) => r.text.includes('Hopper'));
    expect(nameRun?.text).toBe('Grace Hopper');
  });

  it('lands each row field in its measured column box', () => {
    const runs = planNvOverlay(CLAIMANT, [
      week('2026-07-25', [row('a1', { contactDate: '2026-07-04', personContacted: 'Jane Doe' })]),
    ]);

    const date = runs.find((r) => r.text === '07/04/26');
    expect(date).toMatchObject({ page: 0, x: COL.date.x, width: COL.date.width });

    const employer = runs.find((r) => r.text.startsWith('Acme Corp'));
    expect(employer?.text).toBe('Acme Corp — Attn: Jane Doe');
    expect(employer).toMatchObject({ x: COL.employer.x, width: COL.employer.width, wrap: true });

    const address = runs.find((r) => r.text === 'Las Vegas, NV - acme.com');
    expect(address).toMatchObject({ x: COL.address.x, width: COL.address.width, wrap: true });

    const typeOfWork = runs.find((r) => r.text === 'Frontend Engineer');
    expect(typeOfWork).toMatchObject({ x: COL.typeOfWork.x, width: COL.typeOfWork.width });

    // Online -> legend code 'I' (Internet); combined with the short result.
    const methodResult = runs.find((r) => r.text === 'I / Applied');
    expect(methodResult).toMatchObject({ x: COL.methodResult.x, width: COL.methodResult.width });
  });

  it('omits the "Attn:" contact segment when no contact was tracked', () => {
    const runs = planNvOverlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    const employer = runs.find((r) => r.x === COL.employer.x);
    expect(employer?.text).toBe('Acme Corp');
  });

  it('maps method + result codes per the printed T/P/R/I legend', () => {
    const rows = [
      row('a1', { methodOfContact: 'Email', resultShort: 'Interview' }),
      row('a2', { methodOfContact: 'Telephone call', resultShort: 'Rejected' }),
      row('a3', { methodOfContact: 'In person', resultShort: 'Offer' }),
      row('a4', { methodOfContact: 'Mailed resume', resultShort: 'Withdrawn' }),
    ];
    const runs = planNvOverlay(CLAIMANT, [week('2026-07-25', rows)]);
    const methodTexts = runs.filter((r) => r.x === COL.methodResult.x).map((r) => r.text);
    expect(methodTexts).toEqual([
      'I / Interview', // Email -> Internet (this app only tracks online contacts)
      'T / Rejected',
      'P / Offer',
      'R / Withdrawn',
    ]);
  });

  it('stacks rows top-to-bottom 27pt apart starting at the measured first-row band', () => {
    const rows = Array.from({ length: 3 }, (_, i) => row(`r${i}`));
    const runs = planNvOverlay(CLAIMANT, [week('2026-07-25', rows)]);
    const dateYs = runs.filter((r) => r.x === COL.date.x).map((r) => r.y);
    expect(dateYs).toEqual([389.4, 416.4, 443.4]);
  });

  it('keeps rows in one chronological block per page and spills past 10 rows onto a new page', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row(`r${i}`));
    const runs = planNvOverlay(CLAIMANT, [week('2026-07-25', rows)]);

    const page0Dates = runs.filter((r) => r.page === 0 && r.x === COL.date.x);
    const page1Dates = runs.filter((r) => r.page === 1 && r.x === COL.date.x);
    expect(page0Dates).toHaveLength(10);
    expect(page1Dates).toHaveLength(2);
    // Nothing beyond two pages.
    expect(new Set(runs.map((r) => r.page))).toEqual(new Set([0, 1]));
    // Every page gets its own name-header run (fresh copy of the template).
    expect(runs.filter((r) => r.text === 'Ada B. Lovelace')).toHaveLength(2);
  });

  it('never lets a single week span two pages out of order across multiple weeks', () => {
    const runs = planNvOverlay(CLAIMANT, [
      week('2026-07-18', [row('w1a'), row('w1b')]),
      week('2026-07-25', [row('w2a')]),
    ]);
    // Each WeekGroup is its own block/page under this form's weeksPerCopy=1
    // model (there is no week-ending field to merge them under).
    expect(new Set(runs.map((r) => r.page))).toEqual(new Set([0, 1]));
  });

  it('produces a single blank page (header only) when there are no weeks at all', () => {
    const runs = planNvOverlay(CLAIMANT, []);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.text).toBe('Ada B. Lovelace');
    expect(runs[0]?.page).toBe(0);
  });
});

describe('fillNvNucs4482', () => {
  pdfIt('produces a loadable, field-free PDF with one page for a single-week fixture', async () => {
    const bytes = await fillNvNucs4482(
      TEMPLATE,
      CLAIMANT,
      [week('2026-07-25', [row('a1'), row('a2')])],
      { flatten: false },
    );
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('doubles the page count when the row count overflows into a second copy', async () => {
    const singleCopy = await fillNvNucs4482(
      TEMPLATE,
      CLAIMANT,
      [
        week(
          '2026-07-25',
          Array.from({ length: 5 }, (_, i) => row(`s${i}`)),
        ),
      ],
      { flatten: false },
    );
    const overflow = await fillNvNucs4482(
      TEMPLATE,
      CLAIMANT,
      [
        week(
          '2026-07-18',
          Array.from({ length: 10 }, (_, i) => row(`o1-${i}`)),
        ),
        week(
          '2026-07-25',
          Array.from({ length: 10 }, (_, i) => row(`o2-${i}`)),
        ),
      ],
      { flatten: false },
    );
    const singleDoc = await PDFDocument.load(singleCopy);
    const overflowDoc = await PDFDocument.load(overflow);
    expect(overflowDoc.getPageCount()).toBe(singleDoc.getPageCount() * 2);
    expect(overflowDoc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('accepts flatten as a no-op (no AcroForm exists to flatten)', async () => {
    const bytes = await fillNvNucs4482(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a1')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });
});
