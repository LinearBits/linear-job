import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillNMWorkSearchLog } from './nm-work-search-log';

const { available, bytes: TEMPLATE } = testTemplate('nm-work-search-log.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Santa Fe, NM - acme.com',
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

describe('fillNMWorkSearchLog', () => {
  pdfIt(
    'fills each row into its Text{4R-3}..Text{4R} columns and checks one box per group',
    async () => {
      const rows = [
        row('a1', { contactDate: '2026-07-20' }),
        row('a2', {
          methodOfContact: 'Email',
          resultShort: 'Interview',
          personContacted: 'Jane Doe',
        }),
        row('a3', { resultShort: 'Rejected' }),
        row('a4', { resultShort: 'Offer' }),
      ];
      const bytes = await fillNMWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', rows)], {
        flatten: false,
      });
      const form = (await PDFDocument.load(bytes)).getForm();

      // Row 1 = Text1-4: full date (no week label supplies the year), type of
      // work, employer, then contact falling back to the location+site string.
      expect(form.getTextField('Text1').getText()).toBe('07/20/2026');
      expect(form.getTextField('Text2').getText()).toBe('Frontend Engineer');
      expect(form.getTextField('Text3').getText()).toBe('Acme Corp');
      expect(form.getTextField('Text4').getText()).toBe('Santa Fe, NM - acme.com');
      // Row 2 = Text5-8; a tracked contact wins over the fallback.
      expect(form.getTextField('Text8').getText()).toBe('Jane Doe');
      // Row 4 = Text13-16; row 5 stays blank.
      expect(form.getTextField('Text13').getText()).toBe('07/21/2026');
      expect(form.getTextField('Text17').getText() ?? '').toBe('');

      // Row 1: Online = Check Box38, Applied = Check Box40, nothing else.
      expect(form.getCheckBox('Check Box38').isChecked()).toBe(true);
      expect(form.getCheckBox('Check Box33').isChecked()).toBe(false);
      expect(form.getCheckBox('Check Box40').isChecked()).toBe(true);
      expect(form.getCheckBox('Check Box47').isChecked()).toBe(false);
      // Row 2: Email = Check Box48, Interview maps to Interview Date Set = Check Box61.
      expect(form.getCheckBox('Check Box48').isChecked()).toBe(true);
      expect(form.getCheckBox('Check Box61').isChecked()).toBe(true);
      // Row 3 outcome group skips the nonexistent Check Box73: Rejected maps to
      // Not Hiring = Check Box74.
      expect(form.getCheckBox('Check Box74').isChecked()).toBe(true);
      expect(form.getCheckBox('Check Box70').isChecked()).toBe(false);
      // Row 4: Offer maps to Hired = Check Box88 (86 + 2).
      expect(form.getCheckBox('Check Box88').isChecked()).toBe(true);
    },
  );

  pdfIt('checks row 6 method boxes around the nonexistent Check Box110', async () => {
    const rows = [
      row('r1'),
      row('r2'),
      row('r3'),
      row('r4'),
      row('r5'),
      row('r6', { methodOfContact: 'Email' }),
    ];
    const bytes = await fillNMWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', rows)], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();

    // Row 6 Email is Check Box109; row 6 Applied is Check Box117.
    expect(form.getCheckBox('Check Box109').isChecked()).toBe(true);
    expect(form.getCheckBox('Check Box117').isChecked()).toBe(true);
    // Row 5 has no gap: its method boxes run 94-100, so Online = Check Box99.
    expect(form.getCheckBox('Check Box99').isChecked()).toBe(true);
  });

  pdfIt('has no identity fields to leak — every field is a row column or checkbox', async () => {
    const bytes = await fillNMWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    for (const field of form.getFields()) {
      expect(field.getName()).toMatch(/^(Text\d+|Check Box\d+)$/);
    }
  });

  pdfIt('leaves the outcome group unchecked for withdrawn rows', async () => {
    const withdrawn = row('w', { resultShort: 'Withdrawn' });
    const bytes = await fillNMWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [withdrawn])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    for (let n = 40; n <= 47; n++) {
      expect(form.getCheckBox(`Check Box${n}`).isChecked()).toBe(false);
    }
    // The method box is still recorded honestly.
    expect(form.getCheckBox('Check Box38').isChecked()).toBe(true);
  });

  pdfIt('flattening freezes the record', async () => {
    const bytes = await fillNMWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(2);
  });

  pdfIt('spills a >8-entry week onto extra copies, always flattened', async () => {
    const weeks = [
      week(
        '2026-07-18',
        Array.from({ length: 9 }, (_, i) => row(`s${i}`)),
      ),
      week('2026-07-25', [row('b1'), row('b2')]),
    ];
    // keepFillable is requested but multi-copy output must flatten regardless.
    const bytes = await fillNMWorkSearchLog(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    // 9 rows -> 2 blocks, plus week 2's block: 3 copies of the 2-page template.
    expect(doc.getPageCount()).toBe(6);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName:
        'The Extremely Long Employer Agency Name Of Northern New Mexico Incorporated LLC',
    });
    const bytes = await fillNMWorkSearchLog(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('Text3').getText() ?? '';
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
  });
});
