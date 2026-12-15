import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillOKOes622 } from './ok-oes622';

const { available, bytes: TEMPLATE } = testTemplate('ok-oes622.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

const employerField = (n: number) => `Employer Information Address contact name phone Row${n}`;

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Tulsa, OK - acme.com',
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

describe('fillOKOes622', () => {
  pdfIt('fills the header name and maps rows into the exact OES-622 field slots', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a1'),
        row('a2', {
          contactDate: '2026-07-23',
          personContacted: 'Jane Doe',
          resultShort: 'Interview',
          resultLong: 'Interview scheduled',
        }),
      ]),
    ];
    const bytes = await fillOKOes622(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const form = (await PDFDocument.load(bytes)).getForm();

    expect(form.getTextField('Name').getText()).toBe('Ada B Lovelace');
    // Privacy: claimant-ID fields are never written (note the double spaces in
    // the real 'DUA  TAA  number' field name).
    expect(form.getTextField('CID number').getText() ?? '').toBe('');
    expect(form.getTextField('DUA  TAA  number').getText() ?? '').toBe('');

    expect(form.getTextField('DateRow1').getText()).toBe('07/21/2026');
    expect(form.getTextField(employerField(1)).getText()).toBe('Acme Corp\nTulsa, OK - acme.com');
    expect(form.getTextField('Type of Work Applied forRow1').getText()).toBe('Frontend Engineer');
    expect(form.getTextField('Method of ApplicationRow1').getText()).toBe('Online');
    // Results column is ~195pt wide, so the long phrasing is used.
    expect(form.getTextField('ResultsRow1').getText()).toBe('Application submitted');

    expect(form.getTextField('DateRow2').getText()).toBe('07/23/2026');
    expect(form.getTextField(employerField(2)).getText()).toBe(
      'Acme Corp\nTulsa, OK - acme.com\nJane Doe',
    );
    expect(form.getTextField('ResultsRow2').getText()).toBe('Interview scheduled');

    expect(form.getTextField('DateRow3').getText() ?? '').toBe('');
  });

  pdfIt('spills a >10-entry week and a second week onto their own flattened copies', async () => {
    const weeks = [
      week(
        '2026-07-18',
        Array.from({ length: 12 }, (_, i) => row(`r${i}`, { contactDate: '2026-07-14' })),
      ),
      week('2026-07-25', [row('b1')]),
    ];
    // keepFillable is requested but multi-copy output must flatten regardless:
    // 12 rows -> two copies for week 1, plus one copy for week 2.
    const bytes = await fillOKOes622(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('flattening freezes a single-copy record with zero remaining fields', async () => {
    const bytes = await fillOKOes622(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName: 'The Extremely Long Company Name Of Northeastern Oklahoma Incorporated LLC',
      typeOfWork: 'Principal Distributed Systems Reliability Engineering Architect III',
    });
    const bytes = await fillOKOes622(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();

    const typework = form.getTextField('Type of Work Applied forRow1').getText() ?? '';
    expect(typework === long.typeOfWork || typework.endsWith('…')).toBe(true);

    const employerFirstLine =
      (form.getTextField(employerField(1)).getText() ?? '').split('\n')[0] ?? '';
    expect(employerFirstLine === long.employerName || employerFirstLine.endsWith('…')).toBe(true);
  });
});
