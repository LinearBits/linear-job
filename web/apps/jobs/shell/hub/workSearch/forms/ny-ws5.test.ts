import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillNYWs5 } from './ny-ws5';

const { available, bytes: TEMPLATE } = testTemplate('ny-ws5.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-26',
    employerName: 'Acme Corp',
    employerAddress: 'Albany, NY - acme.com',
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
  return { weekEnding, entries: rows, deficient: rows.length < 3 };
}

describe('fillNYWs5', () => {
  pdfIt('fills the header combs and employer-table rows into the correct field slots', async () => {
    // NY benefit weeks end Sunday: 2026-07-26 is a Sunday.
    const weeks = [
      week('2026-07-26', [
        row('a1', { contactDate: '2026-07-20' }),
        row('a2', {
          contactDate: '2026-07-21',
          employerName: 'Globex',
          methodOfContact: 'Email',
          resultShort: 'Interview',
          personContacted: 'J. Smith, Recruiter',
        }),
      ]),
    ];
    const bytes = await fillNYWs5(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    expect(form.getTextField('Contact_LastName').getText()).toBe('Lovelace');
    // No MI box exists — the middle initial rides with the first name.
    expect(form.getTextField('Contact_FirstName').getText()).toBe('Ada B');

    // "CurrentDate" is really the For-Week-Ending header; YY takes 4 digits.
    expect(form.getTextField('CurrentDate_CurrentMM').getText()).toBe('07');
    expect(form.getTextField('CurrentDate_CurrentDD').getText()).toBe('26');
    expect(form.getTextField('CurrentDate_CurrentYY').getText()).toBe('2026');

    // Privacy: NYS ID and last-4-SSN comb boxes are never written.
    for (let i = 1; i <= 9; i++) {
      expect(form.getTextField(`Contact_NYIDNumber${i}`).getText() ?? '').toBe('');
    }
    for (let i = 6; i <= 9; i++) {
      expect(form.getTextField(`Contact_SSN${i}`).getText() ?? '').toBe('');
    }

    // Row 1: the date lives in the misleadingly named Grievance combs.
    expect(form.getTextField('Grievance_DateList_Row1DateMM').getText()).toBe('07');
    expect(form.getTextField('Grievance_DateList_Row1DateDD').getText()).toBe('20');
    expect(form.getTextField('Grievance_DateList_Row1DateYY').getText()).toBe('2026');
    expect(form.getTextField('Employment_JobSearchRecord_Row1PositionApplied').getText()).toBe(
      'Frontend Engineer',
    );
    expect(form.getTextField('Employment_JobSearchRecord_Row1BusinessName').getText()).toBe(
      'Acme Corp',
    );
    // Untracked contact person prints blank — never guessed.
    expect(
      form.getTextField('Employment_JobSearchRecord_Row1PersonContactedNameTitle').getText() ?? '',
    ).toBe('');
    expect(form.getTextField('Employment_JobSearchRecord_Row1MethodOfContact').getText()).toBe(
      'Online',
    );
    expect(form.getTextField('Employment_JobSearchRecord_Row1ContactInformation').getText()).toBe(
      'Albany, NY - acme.com',
    );
    expect(form.getTextField('Employment_JobSearchRecord_Row1Result').getText()).toBe('Applied');

    // Row 2.
    expect(form.getTextField('Grievance_DateList_Row2DateDD').getText()).toBe('21');
    expect(form.getTextField('Employment_JobSearchRecord_Row2BusinessName').getText()).toBe(
      'Globex',
    );
    expect(
      form.getTextField('Employment_JobSearchRecord_Row2PersonContactedNameTitle').getText(),
    ).toBe('J. Smith, Recruiter');
    expect(form.getTextField('Employment_JobSearchRecord_Row2Result').getText()).toBe('Interview');

    // Row 3 stays empty.
    expect(form.getTextField('Employment_JobSearchRecord_Row3BusinessName').getText() ?? '').toBe(
      '',
    );
    expect(form.getTextField('Grievance_DateList_Row3DateMM').getText() ?? '').toBe('');

    // The Other-Activities table (Grievance rows 6-10 + ActionList) stays blank:
    // every exported row is a direct employer contact.
    expect(form.getTextField('Grievance_DateList_Row6DateMM').getText() ?? '').toBe('');
    expect(form.getTextField('Grievance_ActionList_Row1Action').getText() ?? '').toBe('');
  });

  pdfIt('spills a >5-contact week onto extra copies and flattens multi-copy output', async () => {
    const weeks = [
      week(
        '2026-07-19',
        Array.from({ length: 7 }, (_, i) => row(`w1r${i}`)),
      ),
      week('2026-07-26', [row('w2r0')]),
    ];
    // keepFillable is requested but multi-copy output must flatten regardless.
    const bytes = await fillNYWs5(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    // Week 1 needs two copies (5 + 2 contacts), week 2 one; 2 pages per copy.
    expect(doc.getPageCount()).toBe(6);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('flattening freezes the record and leaves zero fields', async () => {
    const bytes = await fillNYWs5(TEMPLATE, CLAIMANT, [week('2026-07-26', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(2);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName: 'The Extremely Long Company Name Of Upstate New York Incorporated LLC',
    });
    const bytes = await fillNYWs5(TEMPLATE, CLAIMANT, [week('2026-07-26', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('Employment_JobSearchRecord_Row1BusinessName').getText() ?? '';
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the DoNotScroll field.
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
  });
});
