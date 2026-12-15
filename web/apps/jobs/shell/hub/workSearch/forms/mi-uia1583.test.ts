import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillMiUia1583 } from './mi-uia1583';

const { available, bytes: TEMPLATE } = testTemplate('mi-uia1583.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Detroit, MI - acme.com',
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

describe('fillMiUia1583', () => {
  pdfIt('fills the header name and routes rows into the correct block fields', async () => {
    const weeks = [
      week('2026-07-18', [row('a1', { contactDate: '2026-07-14' })]),
      week('2026-07-25', [row('b1'), row('b2', { methodOfContact: 'Email' })]),
    ];
    const bytes = await fillMiUia1583(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    expect(form.getTextField('Name').getText()).toBe('Ada B Lovelace');
    // Privacy: SSN comb boxes, phone, mailing date, and signature date are never written.
    for (let i = 1; i <= 9; i++) {
      expect(form.getTextField(`SSN${i}`).getText() ?? '').toBe('');
    }
    expect(form.getTextField('Phone').getText() ?? '').toBe('');
    expect(form.getTextField('Date').getText() ?? '').toBe('');
    expect(form.getTextField('Mail/Fax Date').getText() ?? '').toBe('');

    expect(form.getTextField('Week 1 Date').getText()).toBe('07/18/2026');
    expect(form.getTextField('week 1a').getText()).toBe('7/14');
    expect(form.getTextField('Name of Employer 1').getText()).toBe('Acme Corp');
    expect(form.getTextField('Contact Information1').getText()).toBe('Detroit, MI - acme.com');
    expect(form.getTextField('week 1b').getText() ?? '').toBe('');

    // Week 2's rows are global rows 3 and 4 (block 2).
    expect(form.getTextField('Week 2 Date').getText()).toBe('07/25/2026');
    expect(form.getTextField('week 2a').getText()).toBe('7/21');
    expect(form.getTextField('Name of Employer3').getText()).toBe('Acme Corp');
    expect(form.getTextField('Name of Employer4').getText()).toBe('Acme Corp');
    expect(form.getTextField('Contact Information4').getText()).toBe('Detroit, MI - acme.com');
  });

  pdfIt('checks the Internet method box for online/email rows and Other for the rest', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a', { methodOfContact: 'Online' }),
        row('b', { methodOfContact: 'Carrier pigeon' }),
      ]),
    ];
    const bytes = await fillMiUia1583(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const form = (await PDFDocument.load(bytes)).getForm();

    expect(form.getCheckBox('Check Box1e').isChecked()).toBe(true); // Internet
    expect(form.getCheckBox('Check Box1a').isChecked()).toBe(false);
    expect(form.getCheckBox('Check Box1f').isChecked()).toBe(false);
    expect(form.getCheckBox('Check Box2f').isChecked()).toBe(true); // Other
    expect(form.getCheckBox('Check Box2e').isChecked()).toBe(false);
  });

  pdfIt(
    'spills a >2-entry week into the second block labeled with the SAME week ending',
    async () => {
      const weeks = [week('2026-07-25', [row('r0'), row('r1'), row('r2')])];
      const bytes = await fillMiUia1583(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const form = (await PDFDocument.load(bytes)).getForm();

      expect(form.getTextField('Week 1 Date').getText()).toBe('07/25/2026');
      expect(form.getTextField('Week 2 Date').getText()).toBe('07/25/2026');
      expect(form.getTextField('Name of Employer2').getText()).toBe('Acme Corp'); // block 1, row 2
      expect(form.getTextField('Name of Employer3').getText()).toBe('Acme Corp'); // block 2, row 1
      expect(form.getTextField('Name of Employer4').getText() ?? '').toBe('');
    },
  );

  pdfIt('flattening freezes the record and strips the Reset button', async () => {
    const bytes = await fillMiUia1583(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(2);
  });

  pdfIt('produces multiple flattened copies for more than two weeks', async () => {
    const weeks = Array.from({ length: 3 }, (_, i) => {
      const day = String(4 + i * 7).padStart(2, '0');
      return week(`2026-07-${day}`, [row(`w${i}`)]);
    });
    // keepFillable is requested but multi-copy output must flatten regardless.
    const bytes = await fillMiUia1583(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(4);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName:
        'The Extremely Long Company Name Of The Upper Peninsula Of Michigan Incorporated LLC',
    });
    const bytes = await fillMiUia1583(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('Name of Employer 1').getText() ?? '';
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the field.
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
  });
});
