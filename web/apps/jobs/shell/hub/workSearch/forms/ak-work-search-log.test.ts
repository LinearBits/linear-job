import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { akAdapter, fillAkWorkSearchLog, planAkOverlay } from './ak-work-search-log';

const { available, bytes: TEMPLATE } = testTemplate('ak-work-search-log.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Chicago, IL - acme.com',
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
  return { weekEnding, entries: rows, deficient: rows.length < 2 };
}

describe('planAkOverlay', () => {
  it('places date, employer and address runs inside their measured column boxes', () => {
    const weeks = [week('2026-07-25', [row('a1', { contactDate: '2026-07-21' })])];
    const runs = planAkOverlay(weeks);

    const date = runs.find((r) => r.text === '07/21/2026');
    expect(date).toBeDefined();
    expect(date?.page).toBe(0);
    expect(date?.x).toBeCloseTo(26.75);
    expect(date?.width).toBeCloseTo(90);
    expect(date?.align).toBe('center');

    const employer = runs.find((r) => r.text === 'Acme Corp');
    expect(employer).toBeDefined();
    expect(employer?.x).toBeCloseTo(116.75);
    expect(employer?.width).toBeCloseTo(337.25);
    expect(employer?.maxLines).toBe(2);

    const address = runs.find((r) => r.text === 'Chicago, IL - acme.com');
    expect(address).toBeDefined();
    // The Address sub-blank sits to the right of the Employer column, inside
    // the composite Method-of-contact cell, and is not the full row height —
    // it's a single sub-line pinned just above the "Address ____" underline.
    expect(address?.x).toBeCloseTo(494);
    expect(address?.width).toBeCloseTo(259.5);
    expect(address!.height).toBeLessThan(45);
    expect(address!.y).toBeGreaterThan(runs.find((r) => r === date)!.y);
  });

  it('never plans a run for personContacted, typeOfWork, or result — this form has no such columns', () => {
    const weeks = [
      week('2026-07-25', [
        row('a1', {
          personContacted: 'Jane Doe',
          typeOfWork: 'Frontend Engineer',
          resultShort: 'Interview',
          resultLong: 'Interview scheduled',
        }),
      ]),
    ];
    const runs = planAkOverlay(weeks);
    const texts = runs.map((r) => r.text);
    expect(texts).not.toContain('Jane Doe');
    expect(texts).not.toContain('Frontend Engineer');
    expect(texts).not.toContain('Interview');
    expect(texts).not.toContain('Interview scheduled');
  });

  it('never plans a run carrying the bare method-of-contact category — Email/Website blanks want a literal address, not a category label', () => {
    const weeks = [week('2026-07-25', [row('a1', { methodOfContact: 'Email' })])];
    const runs = planAkOverlay(weeks);
    expect(runs.some((r) => r.text === 'Email')).toBe(false);
  });

  it('stacks up to 6 rows per page at the measured 45pt row pitch, one row per contact', () => {
    const weeks = [
      week(
        '2026-07-25',
        Array.from({ length: 6 }, (_, i) => row(`a${i}`, { employerName: `Employer ${i}` })),
      ),
    ];
    const runs = planAkOverlay(weeks);
    const employerYs = Array.from(
      { length: 6 },
      (_, i) => runs.find((r) => r.text === `Employer ${i}`)!.y,
    );
    expect(employerYs).toEqual([327.5, 372.5, 417.5, 462.5, 507.5, 552.5]);
  });

  it('spills a 7-contact week onto a second page, only 6 rows per page', () => {
    const weeks = [
      week(
        '2026-07-25',
        Array.from({ length: 7 }, (_, i) => row(`a${i}`, { employerName: `Employer ${i}` })),
      ),
    ];
    const runs = planAkOverlay(weeks);
    const page0Employers = runs.filter((r) => r.page === 0 && r.text.startsWith('Employer'));
    const page1Employers = runs.filter((r) => r.page === 1 && r.text.startsWith('Employer'));
    expect(page0Employers).toHaveLength(6);
    expect(page1Employers).toHaveLength(1);
    expect(page1Employers[0]?.text).toBe('Employer 6');
    // The overflow row is the first row on its own page — same top-of-table position.
    expect(page1Employers[0]?.y).toBeCloseTo(327.5);
  });

  it("prints each row's own full date — there is no week-ending field on this form", () => {
    const weeks = [
      week('2026-07-18', [row('a1', { contactDate: '2026-07-14' })]),
      week('2026-07-25', [row('b1', { contactDate: '2026-07-23' })]),
    ];
    const runs = planAkOverlay(weeks);
    expect(runs.some((r) => r.text === '07/14/2026')).toBe(true);
    expect(runs.some((r) => r.text === '07/23/2026')).toBe(true);
  });

  it('emits no runs for an empty week (no rows to print)', () => {
    const runs = planAkOverlay([week('2026-07-25', [])]);
    expect(runs).toEqual([]);
  });
});

describe('fillAkWorkSearchLog / akAdapter', () => {
  pdfIt(
    'produces a loadable PDF with the expected page count and zero AcroForm fields',
    async () => {
      const weeks = [week('2026-07-25', [row('a1')])];
      const bytes = await fillAkWorkSearchLog(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(1);
      expect(doc.getForm().getFields()).toHaveLength(0);
    },
  );

  pdfIt(
    'emits exactly 2x the single-copy page count when a week overflows into a second copy',
    async () => {
      const oneCopy = [week('2026-07-25', [row('a1')])];
      const oneCopyBytes = await fillAkWorkSearchLog(TEMPLATE, CLAIMANT, oneCopy, {
        flatten: false,
      });
      const oneCopyDoc = await PDFDocument.load(oneCopyBytes);

      const twoCopy = [
        week(
          '2026-07-25',
          Array.from({ length: akAdapter.rowsPerWeek + 1 }, (_, i) => row(`a${i}`)),
        ),
      ];
      const twoCopyBytes = await fillAkWorkSearchLog(TEMPLATE, CLAIMANT, twoCopy, {
        flatten: false,
      });
      const twoCopyDoc = await PDFDocument.load(twoCopyBytes);

      expect(twoCopyDoc.getPageCount()).toBe(oneCopyDoc.getPageCount() * 2);
      expect(twoCopyDoc.getForm().getFields()).toHaveLength(0);
    },
  );

  it('declares the measured capacity: one flat 6-row copy, no week blocks', () => {
    expect(akAdapter.id).toBe('AK_WORK_SEARCH_LOG');
    expect(akAdapter.stateCode).toBe('AK');
    expect(akAdapter.kind).toBe('overlay');
    expect(akAdapter.weeksPerCopy).toBe(1);
    expect(akAdapter.rowsPerWeek).toBe(6);
  });
});
