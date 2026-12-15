import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillINWorkSearchLog } from './in-work-search-log';

const { available, bytes: TEMPLATE } = testTemplate('in-work-search-log.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Indianapolis, IN - acme.com',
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

describe('fillINWorkSearchLog', () => {
  pdfIt('fills the header and rows into the exact (typo-laden) field names', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a1'),
        row('a2', {
          contactDate: '2026-07-23',
          employerName: 'Globex',
          personContacted: 'Jane Doe',
          resultShort: 'Interview',
          resultLong: 'Interview scheduled',
        }),
      ]),
    ];
    const bytes = await fillINWorkSearchLog(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    expect(form.getTextField('Claimant Name').getText()).toBe('Ada B Lovelace');
    // Privacy: email is contact info we never write (and no SSN/ID field exists).
    expect(form.getTextField('Claimant Email').getText() ?? '').toBe('');

    // Week range: Sunday start derived from the Saturday week-ending.
    expect(form.getTextField('Work Search Activity Log for Week Begnning Sunday').getText()).toBe(
      '07/19/2026',
    );
    expect(form.getTextField('Through Saturday').getText()).toBe('07/25/2026');

    // Row 1 — note "Entry 1" (no #) and the "Phonem" typo are the real names.
    expect(form.getTextField('Choose an activity #1').getText()).toBe(
      'Applied for a job - Frontend Engineer (Online)',
    );
    expect(form.getTextField('Date Completed #1').getText()).toBe('07/21/2026');
    expect(form.getTextField('Activity or Employer Name Entry 1').getText()).toBe('Acme Corp');
    expect(form.getTextField('Location of Activity or Employer #1').getText()).toBe(
      'Indianapolis, IN - acme.com',
    );
    expect(
      form.getTextField('Contact Information, Name, Phonem Email, Web Link #1').getText(),
    ).toBe('Result: Application submitted');

    // Row 2 — "Employe #2" (missing r) and "Phone Email" are the real names.
    expect(form.getTextField('Date Completed #2').getText()).toBe('07/23/2026');
    expect(form.getTextField('Activity or Employer Name Entry 2').getText()).toBe('Globex');
    expect(form.getTextField('Location of Activity or Employe #2').getText()).toBe(
      'Indianapolis, IN - acme.com',
    );
    expect(form.getTextField('Contact Information, Name, Phone Email, Web Link #2').getText()).toBe(
      'Jane Doe; Result: Interview scheduled',
    );

    // Row 3 stays empty.
    expect(form.getTextField('Choose an activity #3').getText() ?? '').toBe('');
    expect(form.getTextField('Activity or Employer Name Entry 3').getText() ?? '').toBe('');

    // Keep-fillable single-copy output keeps the untouched pushbuttons.
    expect(form.getButton('Save')).toBeDefined();
    expect(form.getButton('Print Button')).toBeDefined();
  });

  pdfIt(
    'spills a 2-week fixture with an overflowing week onto extra flattened copies',
    async () => {
      const weeks = [
        week('2026-07-18', [row('w1', { contactDate: '2026-07-14', weekEnding: '2026-07-18' })]),
        // 4 activities > 3 rows per copy: the overflow page repeats the SAME week.
        week(
          '2026-07-25',
          Array.from({ length: 4 }, (_, i) => row(`w2-${i}`)),
        ),
      ];
      // keepFillable is requested but multi-copy output must flatten regardless.
      const bytes = await fillINWorkSearchLog(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(3);
      expect(doc.getForm().getFields()).toHaveLength(0);
    },
  );

  pdfIt('flattening freezes the record and strips the pushbuttons', async () => {
    const bytes = await fillINWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName:
        'The Extremely Long Company Name Of Northern Indiana Incorporated Limited Liability Company LLC',
      typeOfWork: 'Principal Distinguished Staff Software Architecture Engineer IV',
    });
    const bytes = await fillINWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('Activity or Employer Name Entry 1').getText() ?? '';
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the box.
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
    const activity = form.getTextField('Choose an activity #1').getText() ?? '';
    expect(activity.startsWith('Applied for a job')).toBe(true);
    expect(
      activity ===
        'Applied for a job - Principal Distinguished Staff Software Architecture Engineer IV (Online)' ||
        activity.endsWith('…'),
    ).toBe(true);
  });
});
