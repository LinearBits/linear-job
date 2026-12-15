import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillAZUb101a } from './az-ub101a';

const { available, bytes: TEMPLATE } = testTemplate('az-ub101a.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Phoenix, AZ - acme.com',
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

describe('fillAZUb101a', () => {
  pdfIt('fills the header and rows into the English-page field names', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a1'),
        row('a2', {
          contactDate: '2026-07-23',
          employerName: 'Globex',
          employerAddress: 'Tempe, AZ - globex.com',
          personContacted: 'Jane Doe',
          resultShort: 'Interview',
        }),
      ]),
    ];
    const bytes = await fillAZUb101a(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    // Header name prints in the labeled (Last, First, M.I.) order.
    expect(form.getTextField("Claimant's_Name").getText()).toBe('Lovelace, Ada, B.');
    // Privacy: the SSN fields (both pages) are never written.
    expect(form.getTextField('Social_Number').getText() ?? '').toBe('');
    expect(form.getTextField('Número_Seguro').getText() ?? '').toBe('');
    // The UI-claim beginning date is unknown to the app — left for the claimant.
    expect(form.getTextField('Work_Search').getText() ?? '').toBe('');

    // Rows carry their own full contact date (no week label supplies the year).
    expect(form.getTextField('Date_Row1').getText()).toBe('07/21/2026');
    expect(form.getTextField('Type_ContactRow1').getText()).toBe('Online');
    expect(form.getTextField('Name_AddRow1').getText()).toBe('Acme Corp, Phoenix, AZ - acme.com');
    expect(form.getTextField('Phone_NumberRow1').getText() ?? '').toBe('');
    expect(form.getTextField('Name_ContactedRow1').getText() ?? '').toBe('');
    expect(form.getTextField('Type_WorkRow1').getText()).toBe('Frontend Engineer');
    expect(form.getTextField('Results_CommentsRow1').getText()).toBe('Applied');

    expect(form.getTextField('Date_Row2').getText()).toBe('07/23/2026');
    expect(form.getTextField('Name_AddRow2').getText()).toBe('Globex, Tempe, AZ - globex.com');
    expect(form.getTextField('Name_ContactedRow2').getText()).toBe('Jane Doe');
    expect(form.getTextField('Results_CommentsRow2').getText()).toBe('Interview');

    // Row 3 stays empty.
    expect(form.getTextField('Date_Row3').getText() ?? '').toBe('');
    expect(form.getTextField('Name_AddRow3').getText() ?? '').toBe('');

    // Signature row is left for wet signatures (names carry trailing spaces).
    expect(form.getTextField("Claimant's_Signature ").getText() ?? '').toBe('');
    expect(form.getTextField("Date_Claimant's").getText() ?? '').toBe('');

    // The Spanish page ships blank.
    expect(form.getTextField('Nombre_Reclamante').getText() ?? '').toBe('');
    expect(form.getTextField('Fecha_Fila1').getText() ?? '').toBe('');
  });

  pdfIt('addresses the misspelled Name_Addr rows and the trailing-space row-14 name', async () => {
    const rows = Array.from({ length: 14 }, (_, i) =>
      row(`r${i + 1}`, {
        employerName: `Employer ${i + 1}`,
        typeOfWork: `Role ${i + 1}`,
        methodOfContact: i === 13 ? 'Email' : 'Online',
      }),
    );
    const bytes = await fillAZUb101a(TEMPLATE, CLAIMANT, [week('2026-07-25', rows)], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();

    // Rows 1-6 and 8-10 spell "Add"; rows 7 and 11-14 spell "Addr".
    expect(form.getTextField('Name_AddRow6').getText()).toBe('Employer 6, Phoenix, AZ - acme.com');
    expect(form.getTextField('Name_AddrRow7').getText()).toBe('Employer 7, Phoenix, AZ - acme.com');
    expect(form.getTextField('Name_AddRow8').getText()).toBe('Employer 8, Phoenix, AZ - acme.com');
    expect(form.getTextField('Name_AddrRow11').getText()).toBe(
      'Employer 11, Phoenix, AZ - acme.com',
    );
    expect(form.getTextField('Name_AddrRow14').getText()).toBe(
      'Employer 14, Phoenix, AZ - acme.com',
    );
    // Row 14's method column name really ends in two spaces.
    expect(form.getTextField('Type_ContactRow14  ').getText()).toBe('Email');
    expect(form.getTextField('Date_Row14').getText()).toBe('07/21/2026');
    expect(form.getTextField('Type_WorkRow14').getText()).toBe('Role 14');
  });

  pdfIt(
    'spills a 2-week fixture with an overflowing week onto extra flattened copies',
    async () => {
      const weeks = [
        week('2026-07-18', [row('w1', { contactDate: '2026-07-14', weekEnding: '2026-07-18' })]),
        // 15 activities > 14 rows per copy: the overflow copy continues the SAME week.
        week(
          '2026-07-25',
          Array.from({ length: 15 }, (_, i) => row(`w2-${i}`)),
        ),
      ];
      // keepFillable is requested but multi-copy output must flatten regardless.
      const bytes = await fillAZUb101a(TEMPLATE, CLAIMANT, weeks, { flatten: false });
      const doc = await PDFDocument.load(bytes);
      // Three copies of the two-page template: week 1, week 2 rows 1-14, week 2 row 15.
      expect(doc.getPageCount()).toBe(6);
      expect(doc.getForm().getFields()).toHaveLength(0);
    },
  );

  pdfIt('flattening freezes the record with zero remaining fields', async () => {
    const bytes = await fillAZUb101a(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName:
        'The Extremely Long Company Name Of Northern Arizona Incorporated Limited Liability Company LLC',
      employerAddress: 'Flagstaff, AZ - extremelylongcompanyname.example.com',
      typeOfWork: 'Principal Distinguished Staff Software Architecture Engineer IV',
    });
    const bytes = await fillAZUb101a(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const combined = `${long.employerName}, ${long.employerAddress}`;
    const name = form.getTextField('Name_AddRow1').getText() ?? '';
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the DoNotScroll box.
    expect(name === combined || name.endsWith('…')).toBe(true);
    const work = form.getTextField('Type_WorkRow1').getText() ?? '';
    expect(work === long.typeOfWork || work.endsWith('…')).toBe(true);
  });
});
