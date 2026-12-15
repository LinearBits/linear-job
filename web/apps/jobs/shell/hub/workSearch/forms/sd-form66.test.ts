import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillSdForm66, planSdForm66Overlay } from './sd-form66';

const { available, bytes: TEMPLATE } = testTemplate('sd-form66.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Sioux Falls, SD - acme.com',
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

describe('planSdForm66Overlay', () => {
  it('places the claimant name on the underline and never touches an identity field', () => {
    const plan = planSdForm66Overlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    const name = plan.find((c) => c.field === 'name');
    expect(name?.text).toBe('Ada B. Lovelace');
    expect(name?.page).toBe(0);

    // This form has no SSN, claimant-ID, signature, or date-signed field at
    // all, so the allow-list of fields the planner may ever emit excludes
    // them by construction.
    const allowed = new Set([
      'name',
      'contactDate',
      'employerName',
      'employerAddress',
      'methodOfContact',
      'personContacted',
      'typeOfWork',
    ]);
    for (const cell of plan) expect(allowed.has(cell.field)).toBe(true);
  });

  it('omits the name cell when the claimant has no name at all', () => {
    const plan = planSdForm66Overlay({ firstName: '', middleInitial: '', lastName: '' }, [
      week('2026-07-25', [row('a1')]),
    ]);
    expect(plan.find((c) => c.field === 'name')).toBeUndefined();
  });

  it('lands each column in its measured box on the first physical row', () => {
    const plan = planSdForm66Overlay(CLAIMANT, [
      week('2026-07-25', [
        row('a1', { personContacted: 'J. Smith, Recruiter', methodOfContact: 'Email' }),
      ]),
    ]);
    const byField = new Map(plan.filter((c) => c.field !== 'name').map((c) => [c.field, c]));

    const date = byField.get('contactDate')!;
    expect(date.text).toBe('07/21/2026'); // full MM/DD/YYYY — this form has no week-ending blank
    expect(date.x).toBeCloseTo(24.98, 1);
    expect(date.width).toBeCloseTo(45.05, 1);
    expect(date.y).toBeCloseTo(202.58, 1);

    const name = byField.get('employerName')!;
    expect(name.text).toBe('Acme Corp');
    expect(name.x).toBeCloseTo(70.03, 1);
    expect(name.wrap).toBe(true);

    const address = byField.get('employerAddress')!;
    expect(address.x).toBeCloseTo(196.05, 1);
    expect(address.width).toBeCloseTo(234.08, 1);

    const method = byField.get('methodOfContact')!;
    expect(method.text).toBe('Email');
    expect(method.x).toBeCloseTo(430.13, 1);

    const person = byField.get('personContacted')!;
    expect(person.text).toBe('J. Smith, Recruiter');
    expect(person.x).toBeCloseTo(493.15, 1);

    const title = byField.get('typeOfWork')!;
    expect(title.text).toBe('Frontend Engineer');
    expect(title.x).toBeCloseTo(619.2, 1);
    expect(title.width).toBeCloseTo(139.41, 1);

    // No result/outcome column exists on this form.
    expect(plan.some((c) => c.text === 'Applied' || c.text === 'Application submitted')).toBe(
      false,
    );
  });

  it('prints a blank personContacted as nothing rather than a guess', () => {
    const plan = planSdForm66Overlay(CLAIMANT, [week('2026-07-25', [row('a1')])]);
    expect(plan.find((c) => c.field === 'personContacted')).toBeUndefined();
  });

  it('packs rows continuously across week boundaries instead of one page per week', () => {
    // Three small weeks (2 + 1 + 2 = 5 contacts) should all land on page 0,
    // in five consecutive physical rows — this form has no per-week
    // grouping printed anywhere, so nothing should force a page break.
    const weeks = [
      week('2026-07-11', [row('w1a'), row('w1b')]),
      week('2026-07-18', [row('w2a')]),
      week('2026-07-25', [row('w3a'), row('w3b')]),
    ];
    const plan = planSdForm66Overlay(CLAIMANT, weeks);
    const dateCells = plan.filter((c) => c.field === 'contactDate');
    expect(dateCells).toHaveLength(5);
    expect(new Set(dateCells.map((c) => c.page))).toEqual(new Set([0]));

    // Five distinct row tops, all within the 12-row table.
    const tops = new Set(dateCells.map((c) => c.y));
    expect(tops.size).toBe(5);
  });

  it('spills a 13th contact onto row 0 of a second page copy', () => {
    const rows = Array.from({ length: 13 }, (_, i) => row(`r${i}`));
    const plan = planSdForm66Overlay(CLAIMANT, [week('2026-07-25', rows)]);
    const dateCells = plan.filter((c) => c.field === 'contactDate');
    expect(dateCells).toHaveLength(13);
    expect(dateCells.filter((c) => c.page === 0)).toHaveLength(12);
    expect(dateCells.filter((c) => c.page === 1)).toHaveLength(1);
    // Row 0 of the second page reuses the same measured top edge as row 0 of
    // the first — it is a fresh copy of the same template page.
    const firstPageRow0 = dateCells.find((c) => c.page === 0 && c.y === dateCells[0]?.y);
    const secondPageRow0 = dateCells.find((c) => c.page === 1);
    expect(secondPageRow0?.y).toBeCloseTo(firstPageRow0!.y, 5);
  });

  it('never overflows a narrow column: long values stay inside their measured width', () => {
    const long = row('long', {
      employerName: 'The Extremely Long Company Name Of Sioux Falls Incorporated LLC',
      typeOfWork: 'Senior Staff Software Engineer, Platform Infrastructure Team',
    });
    const plan = planSdForm66Overlay(CLAIMANT, [week('2026-07-25', [long])]);
    const name = plan.find((c) => c.field === 'employerName')!;
    const title = plan.find((c) => c.field === 'typeOfWork')!;
    // The planner records the full text (the painter shrinks/wraps it) — the
    // box width is what actually bounds it on the page.
    expect(name.text).toBe(long.employerName);
    expect(name.width).toBeCloseTo(126.02, 1);
    expect(title.text).toBe(long.typeOfWork);
    expect(title.width).toBeCloseTo(139.41, 1);
  });
});

describe('fillSdForm66 (smoke)', () => {
  pdfIt('produces a loadable PDF with zero AcroForm fields', async () => {
    const bytes = await fillSdForm66(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a1')])], {
      flatten: false,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('produces exactly 2x the single-copy pages when contacts overflow one page', async () => {
    const single = await fillSdForm66(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a1')])], {
      flatten: false,
    });
    const singleDoc = await PDFDocument.load(single);

    const rows = Array.from({ length: 13 }, (_, i) => row(`r${i}`));
    const overflow = await fillSdForm66(TEMPLATE, CLAIMANT, [week('2026-07-25', rows)], {
      flatten: false,
    });
    const overflowDoc = await PDFDocument.load(overflow);

    expect(overflowDoc.getPageCount()).toBe(singleDoc.getPageCount() * 2);
    expect(overflowDoc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('accepts opts.flatten as a no-op (there is nothing to flatten)', async () => {
    const bytes = await fillSdForm66(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a1')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });
});
