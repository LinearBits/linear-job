import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillWVWorkSearchLog } from './wv-work-search-log';

const { available, bytes: TEMPLATE } = testTemplate('wv-work-search-log.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Charleston, WV - acme.com',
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
  return { weekEnding, entries: rows, deficient: rows.length < 4 };
}

describe('fillWVWorkSearchLog', () => {
  pdfIt(
    'fills both page headers and the four activity blocks into the exact field names',
    async () => {
      const weeks = [
        week('2026-07-25', [
          row('a1', { contactDate: '2026-07-20' }),
          row('a2', {
            contactDate: '2026-07-21',
            employerName: 'Globex',
            methodOfContact: 'Email',
            personContacted: 'recruiter@globex.com',
          }),
          row('a3', {
            contactDate: '2026-07-22',
            employerName: 'Initech',
            methodOfContact: 'Email',
          }),
          row('a4', {
            contactDate: '2026-07-23',
            employerName: 'Hooli',
            methodOfContact: 'In Person',
          }),
        ]),
      ];
      const bytes = await fillWVWorkSearchLog(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const doc = await PDFDocument.load(bytes);
      const form = doc.getForm();

      // Both page headers carry the same claimant name.
      expect(form.getTextField('Claimant Name-1').getText()).toBe('Ada B Lovelace');
      expect(form.getTextField('Claimant Name-3').getText()).toBe('Ada B Lovelace');
      // Privacy: the WV Claimant ID fields are never written.
      expect(form.getTextField('CID-1').getText() ?? '').toBe('');
      expect(form.getTextField('CID-3').getText() ?? '').toBe('');

      // Block dates; Date-1/Date-3 double as the page-1/page-2 header dates.
      expect(form.getTextField('Date-1').getText()).toBe('07/20/2026');
      expect(form.getTextField('Date-2').getText()).toBe('07/21/2026');
      expect(form.getTextField('Date-3').getText()).toBe('07/22/2026');
      expect(form.getTextField('Date-4').getText()).toBe('07/23/2026');

      // Employer columns; Name-N carries the position in parentheses (no job-title column).
      expect(form.getTextField('Name-1').getText()).toBe('Acme Corp (Frontend Engineer)');
      expect(form.getTextField('Name-2').getText()).toBe('Globex (Frontend Engineer)');
      expect(form.getTextField('Name-3').getText()).toBe('Initech (Frontend Engineer)');
      expect(form.getTextField('Name-4').getText()).toBe('Hooli (Frontend Engineer)');
      expect(form.getTextField('Address Line 1-1').getText()).toBe('Charleston, WV - acme.com');
      expect(form.getTextField('Address Line 2-1').getText() ?? '').toBe('');
      expect(form.getTextField('Contact Person-2').getText()).toBe('recruiter@globex.com');
      expect(form.getTextField('Contact Person-1').getText() ?? '').toBe('');
      // Untracked employer data prints blank, never guessed.
      expect(form.getTextField('Phone Number-1').getText() ?? '').toBe('');
      expect(form.getTextField('Email-01').getText() ?? '').toBe('');
      expect(form.getTextField('URL-1').getText() ?? '').toBe('');

      // Activity category: every exported row is a submitted job application.
      expect(form.getCheckBox('Job ApplicationReferral').isChecked()).toBe(true);
      expect(form.getCheckBox('Job ApplicationReferral-0').isChecked()).toBe(true);
      expect(form.getCheckBox('Job ApplicationReferral-1').isChecked()).toBe(true);
      expect(form.getCheckBox('Job ApplicationReferral-2').isChecked()).toBe(true);
      expect(form.getCheckBox('Online Job Search').isChecked()).toBe(false);
      expect(form.getCheckBox('Training Services-5').isChecked()).toBe(false);

      // Method of contact maps to exactly one box per block.
      expect(form.getCheckBox('OnlineWebsite').isChecked()).toBe(true);
      expect(form.getCheckBox('Email').isChecked()).toBe(false);
      expect(form.getCheckBox('Email-0').isChecked()).toBe(true);
      expect(form.getCheckBox('OnlineWebsite-0').isChecked()).toBe(false);
      // Collision trap: activity 3's method checkbox is 'Email-1' while activity
      // 3's employer-email TEXT field is 'Email-3' — the latter stays empty.
      expect(form.getCheckBox('Email-1').isChecked()).toBe(true);
      expect(form.getTextField('Email-3').getText() ?? '').toBe('');
      expect(form.getCheckBox('InPerson-2').isChecked()).toBe(true);

      // Proof Obtained is the claimant's own attestation — always left unchecked.
      expect(form.getCheckBox('Dated ScreenshotPrintout').isChecked()).toBe(false);
      expect(form.getCheckBox('Confirmation EmailReceipt-1').isChecked()).toBe(false);
      expect(form.getCheckBox('Other specify-0').isChecked()).toBe(false);
      expect(form.getCheckBox('Other specify-6').isChecked()).toBe(false);
    },
  );

  pdfIt('leaves later blocks empty when a week has fewer than four activities', async () => {
    const weeks = [week('2026-07-25', [row('a1'), row('a2', { employerName: 'Globex' })])];
    const bytes = await fillWVWorkSearchLog(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const form = (await PDFDocument.load(bytes)).getForm();

    expect(form.getTextField('Name-2').getText()).toBe('Globex (Frontend Engineer)');
    expect(form.getTextField('Name-3').getText() ?? '').toBe('');
    expect(form.getTextField('Date-4').getText() ?? '').toBe('');
    expect(form.getCheckBox('Job ApplicationReferral-1').isChecked()).toBe(false);
    // The page-2 header still names the claimant even with no page-2 activity.
    expect(form.getTextField('Claimant Name-3').getText()).toBe('Ada B Lovelace');
  });

  pdfIt('spills a >4-activity week onto an extra copy and flattens multi-copy output', async () => {
    const weeks = [
      week(
        '2026-07-18',
        Array.from({ length: 5 }, (_, i) => row(`w1r${i}`)),
      ),
      week('2026-07-25', [row('w2r0')]),
    ];
    // keepFillable is requested but multi-copy output must flatten regardless.
    const bytes = await fillWVWorkSearchLog(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    // Week 1 needs two copies (4 + 1 activities), week 2 one copy; 2 pages each.
    expect(doc.getPageCount()).toBe(6);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('flattening freezes the record and leaves zero fields', async () => {
    const bytes = await fillWVWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(2);
  });

  pdfIt('leaves unmappable method values unchecked but still records the activity', async () => {
    const weeks = [week('2026-07-25', [row('a1', { methodOfContact: 'Carrier Pigeon' })])];
    const bytes = await fillWVWorkSearchLog(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const form = (await PDFDocument.load(bytes)).getForm();

    for (const box of ['OnlineWebsite', 'Phone', 'Email', 'Mail', 'InPerson', 'Virtual Meeting']) {
      expect(form.getCheckBox(box).isChecked()).toBe(false);
    }
    expect(form.getCheckBox('Other specify').isChecked()).toBe(false);
    expect(form.getCheckBox('Job ApplicationReferral').isChecked()).toBe(true);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName:
        'The Extremely Long Company Name Of Greater Metropolitan Charleston West Virginia Incorporated LLC',
      typeOfWork: '',
    });
    const bytes = await fillWVWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('Name-1').getText() ?? '';
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the DoNotScroll field.
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
  });
});
