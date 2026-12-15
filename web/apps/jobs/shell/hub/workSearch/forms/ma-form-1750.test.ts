import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillMAForm1750 } from './ma-form-1750';

const { available, bytes: TEMPLATE } = testTemplate('ma-form-1750.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Boston, MA - acme.com',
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

describe('fillMAForm1750', () => {
  pdfIt('fills the header, week dates, and all three per-row field-name variants', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a1', { contactDate: '2026-07-20' }),
        row('a2', {
          contactDate: '2026-07-21',
          employerName: 'Globex',
          typeOfWork: 'Backend Engineer',
          resultLong: 'Interview scheduled',
          personContacted: 'Jane Smith',
        }),
        row('a3', { contactDate: '2026-07-23', methodOfContact: 'Email' }),
      ]),
    ];
    const bytes = await fillMAForm1750(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    expect(form.getTextField('Name').getText()).toBe('Ada B Lovelace');
    // Privacy: the Claimant ID field is never written.
    expect(form.getTextField('mant ID').getText() ?? '').toBe('');
    // The stray Word-export artifact overlaying the "#1" cell stays empty.
    expect(
      form
        .getTextField(
          'Week starting Sunday date  Click here to enter a date  Saturday date Click here to enter a dateRow1',
        )
        .getText() ?? '',
    ).toBe('');

    // Week starting Sunday is derived from the Saturday week ending.
    expect(form.getTextField('Text3').getText()).toBe('07/19/2026');
    expect(form.getTextField('Text4').getText()).toBe('07/25/2026');

    // Row 1 field names.
    expect(form.getTextField('Date1').getText()).toBe('7/20');
    expect(form.getTextField('Position1').getText()).toBe('Frontend Engineer');
    expect(form.getTextField('Employer name and addressEmployer website1').getText()).toBe(
      'Acme Corp - Boston, MA - acme.com',
    );
    expect(form.getTextField('ResultsOnl ne Phone Emai Mai In Person').getText()).toBe(
      'Application submitted',
    );
    expect(form.getCheckBox('Onl').isChecked()).toBe(true);
    expect(form.getCheckBox('Emai').isChecked()).toBe(false);
    expect(form.getCheckBox('Submitted').isChecked()).toBe(true);

    // Row 2 field names differ arbitrarily from row 1.
    expect(form.getTextField('2').getText()).toBe('7/21');
    expect(form.getTextField('Text5').getText()).toBe('Backend Engineer');
    expect(form.getTextField('Text7').getText()).toBe('Globex - Boston, MA - acme.com');
    expect(form.getTextField('Onl ne Phone Emai Mai In person').getText()).toBe(
      'Interview scheduled',
    );
    expect(form.getTextField('Person contacted_2').getText()).toBe('Jane Smith');
    expect(form.getCheckBox('Onl_2').isChecked()).toBe(true);
    expect(form.getCheckBox('Submitted job appl').isChecked()).toBe(true);

    // Row 3: an Email contact must land on the row-3 spelling ("Email", not "Emai").
    expect(form.getTextField('3').getText()).toBe('7/23');
    expect(form.getTextField('Text8').getText()).toBe('Frontend Engineer');
    expect(form.getTextField('Text10').getText()).toBe('Acme Corp - Boston, MA - acme.com');
    expect(form.getTextField('Onl ne Phone Email Mail In person').getText()).toBe(
      'Application submitted',
    );
    expect(form.getCheckBox('Email').isChecked()).toBe(true);
    expect(form.getCheckBox('Onl_3').isChecked()).toBe(false);
    expect(form.getCheckBox('Submitted job appl_2').isChecked()).toBe(true);

    // Blank-by-policy columns.
    expect(form.getTextField('Pay rate1').getText() ?? '').toBe('');
    expect(form.getTextField('Contact phone number Contact email').getText() ?? '').toBe('');
    expect(form.getTextField('Text11').getText() ?? '').toBe('');
  });

  pdfIt('leaves every activity-type checkbox unclaimed', async () => {
    // The state's own download shipped 'Job fair_2' stored as /On. The bundled
    // template has been scrubbed (see research/repair-adj034f.py) AND the fill
    // clears these boxes, because a legal record must never print an activity
    // the claimant did not claim. Both layers are asserted here.
    const template = await PDFDocument.load(TEMPLATE);
    expect(template.getForm().getCheckBox('Job fair_2').isChecked()).toBe(false);

    const bytes = await fillMAForm1750(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    expect(form.getCheckBox('Job fair_2').isChecked()).toBe(false);
    for (const name of ['Job fair', 'Job fair_3', 'Network', 'Other', 'Asked about avai']) {
      expect(form.getCheckBox(name).isChecked()).toBe(false);
    }
  });

  pdfIt('spills a >3-entry week onto extra copies labeled with the SAME week dates', async () => {
    const weeks = [
      week(
        '2026-07-25',
        Array.from({ length: 5 }, (_, i) => row(`r${i}`)),
      ),
    ];
    const bytes = await fillMAForm1750(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);

    // Two blocks -> two single-page copies, force-flattened despite flatten:false.
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('produces one flattened page per week for a 2-week fixture', async () => {
    const weeks = [
      week('2026-07-18', [row('a1', { contactDate: '2026-07-14', weekEnding: '2026-07-18' })]),
      week('2026-07-25', [row('b1'), row('b2')]),
    ];
    const bytes = await fillMAForm1750(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('flattening freezes a single-week record with zero remaining fields', async () => {
    const bytes = await fillMAForm1750(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(1);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName:
        'The Extremely Long Company Name Of Greater Boston And All Of Eastern Massachusetts Incorporated LLC',
    });
    const bytes = await fillMAForm1750(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const cell = form.getTextField('Employer name and addressEmployer website1').getText() ?? '';
    const full = `${long.employerName} - ${long.employerAddress}`;
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the DoNotScroll field.
    expect(cell === full || cell.endsWith('…')).toBe(true);
  });
});
