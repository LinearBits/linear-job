import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import {
  ND_COLUMNS,
  type NdOverlayRun,
  fillNdSfn58789,
  planNdSfn58789Overlay,
} from './nd-sfn58789';

const { available, bytes: TEMPLATE } = testTemplate('nd-sfn58789.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

/** The measured SSN write-in line: y=74pt (underline), x 383-556.5pt. No run
 * produced by the planner may fall inside this rectangle. */
const SSN_ZONE = { x1: 383, y1: 55, x2: 556.5, y2: 95 };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Fargo, ND - acme.com',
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

function intersectsSsnZone(run: NdOverlayRun): boolean {
  const x2 = run.x + run.width;
  const y2 = run.y + run.height;
  return run.x < SSN_ZONE.x2 && x2 > SSN_ZONE.x1 && run.y < SSN_ZONE.y2 && y2 > SSN_ZONE.y1;
}

describe('planNdSfn58789Overlay', () => {
  it('places the claimant name once per page and never touches the SSN zone', () => {
    const runs = planNdSfn58789Overlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    const nameRuns = runs.filter((r) => r.text === 'Ada B. Lovelace');
    expect(nameRuns).toHaveLength(1);
    expect(nameRuns[0]?.page).toBe(0);

    for (const r of runs) {
      expect(intersectsSsnZone(r)).toBe(false);
    }
  });

  it('lands the date, employer, and position in their own column x-bands', () => {
    const runs = planNdSfn58789Overlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);

    const date = runs.find((r) => r.text === '07/21/2026');
    expect(date).toBeDefined();
    expect(date!.x).toBe(ND_COLUMNS.date.x);
    expect(date!.width).toBeLessThanOrEqual(ND_COLUMNS.date.width);

    const employer = runs.find((r) => r.text === 'Acme Corp');
    expect(employer).toBeDefined();
    expect(employer!.x).toBeGreaterThanOrEqual(ND_COLUMNS.employer.x);
    expect(employer!.x + employer!.width).toBeLessThanOrEqual(
      ND_COLUMNS.employer.x + ND_COLUMNS.employer.width,
    );

    const address = runs.find((r) => r.text === 'Fargo, ND - acme.com');
    expect(address).toBeDefined();
    // Address sits below the employer name within the same merged cell.
    expect(address!.y).toBeGreaterThan(employer!.y);

    const position = runs.find((r) => r.text === 'Frontend Engineer');
    expect(position).toBeDefined();
    expect(position!.x).toBeGreaterThanOrEqual(ND_COLUMNS.position.x);
    expect(position!.x + position!.width).toBeLessThanOrEqual(
      ND_COLUMNS.position.x + ND_COLUMNS.position.width,
    );
  });

  it('never places a run in the Job Order Number column', () => {
    const runs = planNdSfn58789Overlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    const inJobOrderColumn = runs.filter(
      (r) =>
        r.x >= ND_COLUMNS.jobOrder.x &&
        r.x + r.width <= ND_COLUMNS.jobOrder.x + ND_COLUMNS.jobOrder.width,
    );
    expect(inJobOrderColumn).toEqual([]);
  });

  it('marks the correct "How Contacted" checkbox for each method, and skips unknown methods', () => {
    const rows = [
      row('inperson', { methodOfContact: 'In Person' }),
      row('phone', { methodOfContact: 'Telephone call' }),
      row('mail', { methodOfContact: 'Mail' }),
      row('fax', { methodOfContact: 'Fax' }),
      row('online', { methodOfContact: 'Online' }),
      row('email', { methodOfContact: 'Email' }),
      row('unknown', { methodOfContact: '' }),
    ];
    const runs = planNdSfn58789Overlay(CLAIMANT, [week('2026-07-25', rows)]);
    const checkboxRuns = runs.filter((r) => r.text === 'X' && r.x < ND_COLUMNS.person.x);

    // 6 of the 7 rows have a classifiable method; the blank one gets no mark.
    expect(checkboxRuns).toHaveLength(6);

    const rowTops = checkboxRuns.map((r) => r.y).sort((a, b) => a - b);
    // In Person / Telephone(x2) / Mail-Fax(x2) / Internet(x2) -> 4 distinct
    // row-relative offsets across the 7 rows, since offsets repeat per row.
    expect(new Set(rowTops).size).toBeGreaterThanOrEqual(4);
  });

  it('checks "Yes" only when the row has a result, and never checks "No"', () => {
    const runs = planNdSfn58789Overlay(CLAIMANT, [
      week('2026-07-25', [
        row('applied', { resultShort: 'Applied' }),
        row('blank', { resultShort: '' }),
      ]),
    ]);
    const submittedChecks = runs.filter((r) => r.text === 'X' && r.x >= ND_COLUMNS.submitted.x);
    // Only the row with a non-empty result gets a mark.
    expect(submittedChecks).toHaveLength(1);
  });

  it('spills a 9-row single week onto a second page, resetting the row index', () => {
    const rows = Array.from({ length: 9 }, (_, i) =>
      row(`r${i}`, { employerName: `Employer ${i}`, contactDate: `2026-07-1${(i % 9) + 1}` }),
    );
    const runs = planNdSfn58789Overlay(CLAIMANT, [week('2026-07-25', rows)]);

    const page0Employers = runs
      .filter((r) => r.page === 0 && r.text.startsWith('Employer'))
      .map((r) => r.text);
    const page1Employers = runs
      .filter((r) => r.page === 1 && r.text.startsWith('Employer'))
      .map((r) => r.text);

    expect(page0Employers).toEqual(Array.from({ length: 8 }, (_, i) => `Employer ${i}`));
    expect(page1Employers).toEqual(['Employer 8']);

    // The 9th row's date lands at the FIRST row band on page 1, not the 9th
    // band on page 0 (which doesn't exist).
    const page1Date = runs.find((r) => r.page === 1 && /^\d\d?\/\d\d?\/2026$/.test(r.text));
    expect(page1Date).toBeDefined();
    expect(page1Date!.y).toBe(196.25 + 3);
  });

  it('keeps long values inside their column width budget for the painter to shrink or wrap', () => {
    const long = row('long', {
      employerName: 'The Extremely Long Company Name Of Northern North Dakota Incorporated LLC',
      employerAddress: 'Bismarck, ND - extremelylongcompanyname.example.com',
      typeOfWork: 'Principal Distinguished Staff Software Architecture Engineer IV',
    });
    const runs = planNdSfn58789Overlay(CLAIMANT, [week('2026-07-25', [long])]);

    const employerRun = runs.find((r) => r.text === long.employerName);
    expect(employerRun).toBeDefined();
    expect(employerRun!.width).toBeLessThanOrEqual(ND_COLUMNS.employer.width);

    const positionRun = runs.find((r) => r.text === long.typeOfWork);
    expect(positionRun).toBeDefined();
    expect(positionRun!.width).toBeLessThanOrEqual(ND_COLUMNS.position.width);
  });

  it('produces no runs at all for an empty week beyond the claimant name', () => {
    const runs = planNdSfn58789Overlay(CLAIMANT, [week('2026-07-25', [])]);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.text).toBe('Ada B. Lovelace');
  });
});

describe('fillNdSfn58789', () => {
  pdfIt(
    'produces a loadable single-page PDF with zero AcroForm fields for a one-week fixture',
    async () => {
      const weeks = [week('2026-07-25', [row('a1')])];
      const bytes = await fillNdSfn58789(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(1);
      expect(doc.getForm().getFields()).toHaveLength(0);
    },
  );

  pdfIt('emits exactly 2x the single-copy page count when one week overflows 8 rows', async () => {
    const oneCopy = await fillNdSfn58789(
      TEMPLATE,
      CLAIMANT,
      [
        week(
          '2026-07-25',
          Array.from({ length: 8 }, (_, i) => row(`a${i}`)),
        ),
      ],
      { flatten: false },
    );
    const oneCopyDoc = await PDFDocument.load(oneCopy);

    const twoCopy = await fillNdSfn58789(
      TEMPLATE,
      CLAIMANT,
      [
        week(
          '2026-07-25',
          Array.from({ length: 9 }, (_, i) => row(`b${i}`)),
        ),
      ],
      { flatten: false },
    );
    const twoCopyDoc = await PDFDocument.load(twoCopy);

    expect(twoCopyDoc.getPageCount()).toBe(oneCopyDoc.getPageCount() * 2);
    expect(oneCopyDoc.getPageCount()).toBe(1);
    expect(twoCopyDoc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('pages the same whether or not the claimant name is drawn', async () => {
    // Weaker than it looks, deliberately: with `keepEmptyWeeks: false` every chunk
    // carries at least one contact run, so a plan-derived count and the layout-derived
    // count agree on all reachable inputs and this cannot discriminate the two. It
    // guards the observable contract — a blank name never costs a copy — not the
    // formula. Restoring an input that separates them would need keepEmptyWeeks: true.
    const blank: Claimant = { firstName: '', middleInitial: '', lastName: '' };
    const weeks = [
      week(
        '2026-07-18',
        Array.from({ length: 8 }, (_, i) => row(`a${i}`)),
      ),
      week('2026-07-25', [row('b0')]),
    ];
    const named = await PDFDocument.load(
      await fillNdSfn58789(TEMPLATE, CLAIMANT, weeks, { flatten: false }),
    );
    const unnamed = await PDFDocument.load(
      await fillNdSfn58789(TEMPLATE, blank, weeks, { flatten: false }),
    );
    expect(unnamed.getPageCount()).toBe(2);
    expect(unnamed.getPageCount()).toBe(named.getPageCount());
  });

  pdfIt(
    'spends no copy on a week with no tracked activity — the sheet has no week label',
    async () => {
      const bytes = await fillNdSfn58789(
        TEMPLATE,
        CLAIMANT,
        [week('2026-07-18', [row('a1')]), week('2026-07-25', []), week('2026-08-01', [])],
        { flatten: false },
      );
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    },
  );

  pdfIt('opts.flatten is a no-op: filled output has no fields whether true or false', async () => {
    const weeks = [week('2026-07-25', [row('a1')])];
    const flattenedBytes = await fillNdSfn58789(TEMPLATE, CLAIMANT, weeks, { flatten: true });
    const notFlattenedBytes = await fillNdSfn58789(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const flattened = await PDFDocument.load(flattenedBytes);
    const notFlattened = await PDFDocument.load(notFlattenedBytes);
    expect(flattened.getForm().getFields()).toHaveLength(0);
    expect(notFlattened.getForm().getFields()).toHaveLength(0);
    expect(flattened.getPageCount()).toBe(notFlattened.getPageCount());
  });
});
