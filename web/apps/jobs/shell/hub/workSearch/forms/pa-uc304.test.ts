import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillPAUc304 } from './pa-uc304';

const { available, bytes: TEMPLATE } = testTemplate('pa-uc304.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Pittsburgh, PA - acme.com',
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

describe('fillPAUc304', () => {
  pdfIt('fills the header, week range, and left-half rows into the exact field names', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a1', { contactDate: '2026-07-20' }),
        row('a2', { resultLong: 'Interview scheduled', personContacted: 'Grace Hopper' }),
      ]),
    ];
    const bytes = await fillPAUc304(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    expect(form.getTextField('First Name').getText()).toBe('Ada');
    expect(form.getTextField('Middle Initial').getText()).toBe('B');
    expect(form.getTextField('Last Name').getText()).toBe('Lovelace');

    // Week beginning Sunday is derived as week-ending Saturday minus six days.
    expect(form.getTextField('Work search record for week beginning Sunday').getText()).toBe(
      '07/19/2026',
    );
    expect(form.getTextField('through_Saturday').getText()).toBe('07/25/2026');

    expect(form.getTextField('Date of application - 1').getText()).toBe('07/20/2026');
    expect(form.getTextField('Employer - 1').getText()).toBe(
      'Acme Corp - Pittsburgh, PA - acme.com',
    );
    // No dedicated position column: method and position share the how-applied line.
    expect(form.getTextField('How did you apply for the job - 1').getText()).toBe(
      'Online - Frontend Engineer',
    );
    expect(form.getTextField('Results - 1').getText()).toBe('Application submitted');
    expect(form.getTextField('Employer Contact Name - 2').getText()).toBe('Grace Hopper');
    expect(form.getTextField('Results - 2').getText()).toBe('Interview scheduled');
    expect(form.getTextField('Date of application - 3').getText() ?? '').toBe('');

    // Privacy: SSN, signature date, and PBC initials are never written.
    expect(form.getTextField('Last four digits of Social Security Number').getText() ?? '').toBe(
      '',
    );
    expect(form.getTextField('Date').getText() ?? '').toBe('');
    expect(form.getTextField('initial here').getText() ?? '').toBe('');

    // Right-half activity columns (incl. the irregular 'Date of Activity -2')
    // and the exemption table stay blank for tracked employer contacts.
    expect(form.getTextField('Date of Activity - 1').getText() ?? '').toBe('');
    expect(form.getTextField('Date of Activity -2').getText() ?? '').toBe('');
    expect(form.getTextField('Employer Phone/Email - 1').getText() ?? '').toBe('');
    expect(
      form
        .getTextField(
          'Written Date of Recall - Name of Employer, Union Hiring Hall or Training Program',
        )
        .getText() ?? '',
    ).toBe('');
  });

  pdfIt('spills a >3-entry week into an extra flattened copy and appends later weeks', async () => {
    const weeks = [
      week(
        '2026-07-18',
        Array.from({ length: 4 }, (_, i) => row(`o${i}`, { weekEnding: '2026-07-18' })),
      ),
      week('2026-07-25', [row('b1')]),
    ];
    // keepFillable is requested but multi-copy output must flatten regardless.
    const bytes = await fillPAUc304(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('flattening freezes the record and strips buttons and the signature field', async () => {
    const bytes = await fillPAUc304(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('keeps the signature field and drops RESET/PRINT/SAVE in fillable output', async () => {
    const bytes = await fillPAUc304(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: false,
    });
    const names = (await PDFDocument.load(bytes))
      .getForm()
      .getFields()
      .map((f) => f.getName());
    expect(names).toContain('Signature');
    expect(names).not.toContain('RESET');
    expect(names).not.toContain('PRINT');
    expect(names).not.toContain('SAVE');
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName:
        'The Extremely Long Company Name Of Northeastern Pennsylvania Incorporated Holdings LLC',
      employerAddress: 'Philadelphia, PA - careers.extremely-long-company.example.com',
    });
    const bytes = await fillPAUc304(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const employer = form.getTextField('Employer - 1').getText() ?? '';
    const full = `${long.employerName} - ${long.employerAddress}`;
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the DoNotScroll field.
    expect(employer === full || employer.endsWith('…')).toBe(true);
  });
});
