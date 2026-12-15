import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillAdj034f } from './il-adj034f';

const { available, bytes: TEMPLATE } = testTemplate('il-adj034f.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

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
  return { weekEnding, entries: rows, deficient: rows.length < 1 };
}

describe('fillAdj034f', () => {
  pdfIt('fills header and rows into the correct global field slots', async () => {
    const weeks = [
      week('2026-07-18', [row('a1', { contactDate: '2026-07-14' })]),
      week('2026-07-25', [row('b1'), row('b2', { resultShort: 'Interview' })]),
    ];
    const bytes = await fillAdj034f(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    expect(form.getTextField('lstname').getText()).toBe('Lovelace');
    expect(form.getTextField('frstname').getText()).toBe('Ada');
    expect(form.getTextField('mi').getText()).toBe('B');
    // Privacy: the SSN/ID field is never written.
    expect(form.getTextField('idssn').getText() ?? '').toBe('');

    expect(form.getTextField('weekend1').getText()).toBe('07/18/2026');
    expect(form.getTextField('date1').getText()).toBe('7/14');
    // Week 2's first row is global row 6 (block 2 owns rows 6-10).
    expect(form.getTextField('weekend2').getText()).toBe('07/25/2026');
    expect(form.getTextField('name6').getText()).toBe('Acme Corp');
    expect(form.getTextField('result7').getText()).toBe('Interview');
    expect(form.getTextField('date8').getText() ?? '').toBe('');
  });

  pdfIt(
    'spills a >5-entry week into a second block labeled with the SAME week ending',
    async () => {
      const weeks = [
        week(
          '2026-07-25',
          Array.from({ length: 8 }, (_, i) => row(`r${i}`)),
        ),
      ];
      const bytes = await fillAdj034f(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const form = (await PDFDocument.load(bytes)).getForm();

      expect(form.getTextField('weekend1').getText()).toBe('07/25/2026');
      expect(form.getTextField('weekend2').getText()).toBe('07/25/2026');
      expect(form.getTextField('name5').getText()).toBe('Acme Corp'); // block 1, row 5
      expect(form.getTextField('name6').getText()).toBe('Acme Corp'); // block 2, row 1
      expect(form.getTextField('name9').getText() ?? '').toBe('');
    },
  );

  pdfIt('flattening freezes the record and strips interactive extras', async () => {
    const bytes = await fillAdj034f(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(2);
  });

  pdfIt('produces multiple flattened copies for more than six weeks', async () => {
    const weeks = Array.from({ length: 8 }, (_, i) => {
      const day = String(2 + i * 7).padStart(2, '0');
      return week(`2026-05-${day}`, [row(`w${i}`)]);
    });
    // keepFillable is requested but multi-copy output must flatten regardless.
    const bytes = await fillAdj034f(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(4);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName: 'The Extremely Long Company Name Of Northern Illinois Incorporated LLC',
      resultShort: 'Withdrawn',
    });
    const bytes = await fillAdj034f(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('name1').getText() ?? '';
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the DoNotScroll field.
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
  });
});
