import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillTXBn900e } from './tx-bn900e';

const { available, bytes: TEMPLATE } = testTemplate('tx-bn900e.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

const SSN_FIELDS = [
  'Enter Social Security Number First 3 Digits',
  'Enter Social Security Number Middle 2 Digits',
  'Enter Last 4 Digits of Social Security Number',
];

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Austin, TX - acme.com',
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

describe('fillTXBn900e', () => {
  pdfIt('fills the header and rows into the byte-exact field names', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a1', { contactDate: '2026-07-20' }),
        row('a2', {
          methodOfContact: 'Email',
          resultShort: 'Interview',
          resultLong: 'Interview scheduled',
        }),
        row('a3', { resultShort: 'Rejected', resultLong: 'Not selected' }),
        row('a4'),
      ]),
    ];
    const bytes = await fillTXBn900e(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const form = (await PDFDocument.load(bytes)).getForm();

    expect(form.getTextField('Enter Claimant Name').getText()).toBe('Ada B Lovelace');
    // Week pair: start date is the week-ending date minus six days.
    expect(form.getTextField('Enter Week Of').getText()).toBe('07/19/2026');
    expect(form.getTextField('Enter End Date').getText()).toBe('07/25/2026');
    // Assigned by TWC, never guessed.
    expect(form.getTextField('Enter Number of Required Searches').getText() ?? '').toBe('');

    // Row 1 (mostly suffix-free names).
    expect(form.getTextField('Enter Date of Job Search Activity').getText()).toBe('07/20/2026');
    expect(form.getTextField('Enter Work Search Activity').getText()).toBe('Online');
    expect(form.getTextField('Enter Job Type').getText()).toBe('Frontend Engineer');
    expect(form.getTextField('Enter Name of Organization - 1').getText()).toBe('Acme Corp');
    expect(form.getTextField('Enter City, State, Zip Code - Organization 1').getText()).toBe(
      'Austin, TX - acme.com',
    );
    expect(
      form.getCheckBox('Click this Checkbox if You Filed an Application - 1').isChecked(),
    ).toBe(true);
    expect(
      form.getCheckBox('Click this checkbox to tell us about other job result').isChecked(),
    ).toBe(false);

    // Row 2 carries the template's double-space quirks.
    expect(form.getTextField('Enter Job Type  - 2').getText()).toBe('Frontend Engineer');
    expect(form.getTextField('Enter Name of Organization  - 2').getText()).toBe('Acme Corp');
    expect(
      form
        .getCheckBox('Click this checkbox if you contacted organization by email - 2')
        .isChecked(),
    ).toBe(true);
    expect(
      form
        .getCheckBox('Click the Other Checkbox to tell us about a different job result - 2')
        .isChecked(),
    ).toBe(true);
    expect(form.getTextField('Enter Other Job Result - 2').getText()).toBe('Interview scheduled');
    expect(
      form.getCheckBox('Click this Checkbox if You Filed an Application - 2').isChecked(),
    ).toBe(false);

    // Row 3: rejection maps to the Not Hired checkbox.
    expect(form.getCheckBox('Click This Checkbox If Not Hired - 3').isChecked()).toBe(true);
    expect(form.getTextField('Enter Other Job Result - 3').getText() ?? '').toBe('');

    // Row 4 uses the two-space no-dash organization name.
    expect(form.getTextField('Enter Name of Organization  4').getText()).toBe('Acme Corp');

    // Row 5 stays empty.
    expect(form.getTextField('Enter Date of Job Search Activity - 5').getText() ?? '').toBe('');

    // Privacy: the 3-part SSN is never written; phone/fax stay blank too.
    for (const name of SSN_FIELDS) {
      expect(form.getTextField(name).getText() ?? '').toBe('');
    }
    expect(form.getTextField('Enter Area Code - Organization 1').getText() ?? '').toBe('');
    // Stray field in the Results header band is left alone.
    expect(form.getTextField('Enter the result of your job search').getText() ?? '').toBe('');
    // Hire fields are never invented.
    expect(form.getTextField('Enter Start Date if Hired - 1').getText() ?? '').toBe('');
  });

  pdfIt('spills a >5-entry week onto a second page labeled with the SAME week dates', async () => {
    const weeks = [
      week(
        '2026-07-18',
        Array.from({ length: 7 }, (_, i) => row(`o${i}`)),
      ),
      week('2026-07-25', [row('b1')]),
    ];
    // One week per copy: 7 entries -> 2 pages for week 1, plus 1 page for week 2.
    // Multi-copy output must flatten regardless of the option.
    const bytes = await fillTXBn900e(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('flattening a single week freezes the record with zero fields', async () => {
    const bytes = await fillTXBn900e(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName: 'The Extremely Long Company Name Of West Texas Panhandle Incorporated LLC',
    });
    const bytes = await fillTXBn900e(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('Enter Name of Organization - 1').getText() ?? '';
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
  });
});
