import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillWaEms10313 } from './wa-ems10313';

const { available, bytes: TEMPLATE } = testTemplate('wa-ems10313.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Seattle, WA - acme.com',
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

describe('fillWaEms10313', () => {
  pdfIt(
    'fills header and the three contact columns into the (mislabeled) field names',
    async () => {
      const weeks = [
        week('2026-07-25', [
          row('a1', { contactDate: '2026-07-20' }),
          row('a2', {
            contactDate: '2026-07-21',
            employerName: 'Globex Inc',
            typeOfWork: 'Data Analyst',
            methodOfContact: 'Email',
            resultShort: 'Interview',
          }),
          row('a3', {
            contactDate: '2026-07-22',
            employerName: 'Initech LLC',
            methodOfContact: 'Referral',
            resultShort: 'Rejected',
          }),
        ]),
      ];
      const bytes = await fillWaEms10313(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const form = (await PDFDocument.load(bytes)).getForm();

      // Header: the Name blank is (mis)named after the week-ending label.
      expect(form.getTextField('Jobsearch log for week ending MonthDayYear').getText()).toBe(
        'Lovelace, Ada B',
      );
      expect(form.getTextField('job-search-week').getText()).toBe('07/25/2026');
      // Privacy: the SSN/ID field is never written.
      expect(form.getTextField('ID or SSN').getText() ?? '').toBe('');

      // Column 1 — contact date lives in the field named after the page heading.
      expect(form.getTextField('EMPLOYER CONTACTS AND JOB SEARCH ACTIVITIES').getText()).toBe(
        '07/20/2026',
      );
      expect(form.getRadioGroup('Activity').getSelected()).toBe('employer contact');
      expect(form.getTextField('Employer or business name').getText()).toBe('Acme Corp');
      expect(form.getTextField('Job title or job reference number').getText()).toBe(
        'Frontend Engineer',
      );
      expect(form.getTextField('Employer or business contact information').getText()).toBe(
        'Seattle, WA - acme.com',
      );
      expect(form.getCheckBox('Online').isChecked()).toBe(true);
      expect(form.getCheckBox('By email').isChecked()).toBe(false);
      expect(form.getRadioGroup('Type of Contact').getSelected()).toBe('application resume');

      // Column 2 — including the template's "employer contract2" export typo.
      expect(form.getTextField('Contact Date MMDDYYYY').getText()).toBe('07/21/2026');
      expect(form.getRadioGroup('Activity2').getSelected()).toBe('employer contract2');
      expect(form.getTextField('Employer or business name_2').getText()).toBe('Globex Inc');
      expect(form.getCheckBox('By email-2').isChecked()).toBe(true);
      expect(form.getRadioGroup('Type of Contact2').getSelected()).toBe('Interview2');

      // Column 3 — contact date is the field named "Keep this log for your records".
      expect(form.getTextField('Keep this log for your records').getText()).toBe('07/22/2026');
      expect(form.getRadioGroup('Activity3').getSelected()).toBe('Employer contact');
      expect(form.getTextField('Employer or business name_3').getText()).toBe('Initech LLC');
      // Unmapped method checks Other and writes the free-text blank.
      expect(form.getCheckBox('Other-3').isChecked()).toBe(true);
      expect(form.getTextField('Other contact3').getText()).toBe('Referral');
      expect(form.getRadioGroup('Type of contact3').getSelected()).toBe('application resume3');

      // City/State/Website/Phone stacks stay blank — no fabricated splits.
      expect(form.getTextField('Address').getText() ?? '').toBe('');
      expect(form.getTextField('State').getText() ?? '').toBe('');
      expect(form.getTextField('Website or email address').getText() ?? '').toBe('');
      expect(form.getTextField('Phone number').getText() ?? '').toBe('');
    },
  );

  pdfIt('leaves unused columns empty when a week has fewer than three contacts', async () => {
    const weeks = [week('2026-07-25', [row('a1'), row('a2', { employerName: 'Globex Inc' })])];
    const bytes = await fillWaEms10313(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const form = (await PDFDocument.load(bytes)).getForm();

    expect(form.getTextField('Employer or business name_2').getText()).toBe('Globex Inc');
    expect(form.getTextField('Employer or business name_3').getText() ?? '').toBe('');
    expect(form.getTextField('Keep this log for your records').getText() ?? '').toBe('');
    expect(form.getRadioGroup('Activity3').getSelected()).toBeUndefined();
  });

  pdfIt(
    'spills a 2-week fixture with an overflowing week into flattened per-week copies',
    async () => {
      const weeks = [
        week('2026-07-18', [row('a1', { contactDate: '2026-07-14' })]),
        // 4 contacts overflow the 3 columns: a second copy repeats the SAME week ending.
        week('2026-07-25', [row('b1'), row('b2'), row('b3'), row('b4')]),
      ];
      // keepFillable is requested but multi-copy output must flatten regardless.
      const bytes = await fillWaEms10313(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(3);
      expect(doc.getForm().getFields()).toHaveLength(0);
    },
  );

  pdfIt('flattening a single copy freezes the record with zero remaining fields', async () => {
    const bytes = await fillWaEms10313(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName: 'The Extremely Long Company Name Of The Pacific Northwest Incorporated LLC',
    });
    const bytes = await fillWaEms10313(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('Employer or business name').getText() ?? '';
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the DoNotScroll field.
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
  });
});
