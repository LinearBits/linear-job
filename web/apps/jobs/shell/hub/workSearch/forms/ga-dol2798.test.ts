import { testTemplate } from './templateAssets.testSupport';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Claimant } from '../formAdapter';
import type { WeekGroup, WorkSearchRow } from '../workSearchEntries';
import { fillGADol2798 } from './ga-dol2798';

const { available, bytes: TEMPLATE } = testTemplate('ga-dol2798.pdf');
const pdfIt = it.skipIf(!available);

const CLAIMANT: Claimant = { firstName: 'Ada', middleInitial: 'B', lastName: 'Lovelace' };

function row(id: string, overrides: Partial<WorkSearchRow> = {}): WorkSearchRow {
  return {
    applicationId: id,
    contactDate: '2026-07-21',
    weekEnding: '2026-07-25',
    employerName: 'Acme Corp',
    employerAddress: 'Atlanta, GA - acme.com',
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

describe('fillGADol2798', () => {
  pdfIt('fills header and activity blocks into the correct suffixed field slots', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a1', { contactDate: '2026-07-20' }),
        row('a2', {
          contactDate: '2026-07-21',
          employerName: 'Globex',
          methodOfContact: 'Email',
          resultShort: 'Interview',
          personContacted: 'recruiter@globex.com',
        }),
        row('a3', {
          contactDate: '2026-07-22',
          employerName: 'Initech',
          resultShort: 'Offer',
        }),
      ]),
    ];
    const bytes = await fillGADol2798(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();

    expect(form.getTextField('NAME').getText()).toBe('Ada B Lovelace');
    // Privacy: SSN and signature-date fields are never written.
    expect(form.getTextField('SOCIAL SECURITY NUMBER').getText() ?? '').toBe('');
    expect(form.getTextField('Date').getText() ?? '').toBe('');
    // Employer phone is untracked data — printed blank, never guessed.
    expect(form.getTextField('Phone Number').getText() ?? '').toBe('');

    // Block 1 (bare names).
    expect(form.getTextField('Date of Contact').getText()).toBe('07/20/2026');
    expect(form.getTextField('Business Name').getText()).toBe('Acme Corp');
    expect(form.getTextField('Business AddressWebsite').getText()).toBe('Atlanta, GA - acme.com');
    expect(form.getTextField('Job TitleJob Requisition Number').getText()).toBe(
      'Frontend Engineer',
    );
    expect(form.getCheckBox('Applied for a Job').isChecked()).toBe(true);
    expect(form.getCheckBox('New').isChecked()).toBe(true);
    // Method "check one" is enforced by the adapter: Online -> Internet only.
    expect(form.getCheckBox('Internet').isChecked()).toBe(true);
    expect(form.getCheckBox('Email').isChecked()).toBe(false);
    expect(form.getCheckBox('Telephone').isChecked()).toBe(false);
    expect(form.getCheckBox('InPerson').isChecked()).toBe(false);
    expect(form.getCheckBox('Application Accepted').isChecked()).toBe(true);
    expect(form.getCheckBox('Interview').isChecked()).toBe(false);

    // Block 2 (_2 suffix).
    expect(form.getTextField('Business Name_2').getText()).toBe('Globex');
    expect(
      form.getTextField('Person Contacted Name or Email Address if applicable_2').getText(),
    ).toBe('recruiter@globex.com');
    expect(form.getCheckBox('Email_2').isChecked()).toBe(true);
    expect(form.getCheckBox('Internet_2').isChecked()).toBe(false);
    expect(form.getCheckBox('Interview_2').isChecked()).toBe(true);
    expect(form.getCheckBox('Application Accepted_2').isChecked()).toBe(false);

    // Block 3 (_3 suffix).
    expect(form.getTextField('Business Name_3').getText()).toBe('Initech');
    expect(form.getTextField('Date of Contact_3').getText()).toBe('07/22/2026');
    expect(form.getCheckBox('Job Offer_3').isChecked()).toBe(true);
  });

  pdfIt('spills a >3-activity week onto an extra copy and flattens multi-copy output', async () => {
    const weeks = [
      week(
        '2026-07-18',
        Array.from({ length: 4 }, (_, i) => row(`w1r${i}`)),
      ),
      week('2026-07-25', [row('w2r0')]),
    ];
    // keepFillable is requested but multi-copy output must flatten regardless.
    const bytes = await fillGADol2798(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const doc = await PDFDocument.load(bytes);
    // Week 1 needs two sheets (3 + 1 activities), week 2 one sheet.
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  pdfIt('flattening freezes the record and leaves zero fields', async () => {
    const bytes = await fillGADol2798(TEMPLATE, CLAIMANT, [week('2026-07-25', [row('a')])], {
      flatten: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(1);
  });

  pdfIt('leaves unmappable method values and negative outcomes unchecked', async () => {
    const weeks = [
      week('2026-07-25', [
        row('a1', { methodOfContact: 'Carrier Pigeon', resultShort: 'Rejected' }),
      ]),
    ];
    const bytes = await fillGADol2798(TEMPLATE, CLAIMANT, weeks, { flatten: false });
    const form = (await PDFDocument.load(bytes)).getForm();

    for (const box of ['Internet', 'InPerson', 'Email', 'Telephone']) {
      expect(form.getCheckBox(box).isChecked()).toBe(false);
    }
    for (const box of ['Interview', 'Job Offer', 'Application Accepted']) {
      expect(form.getCheckBox(box).isChecked()).toBe(false);
    }
    // The activity itself is still a real application.
    expect(form.getCheckBox('Applied for a Job').isChecked()).toBe(true);
  });

  pdfIt('shrinks or truncates long values instead of clipping invisibly', async () => {
    const long = row('long', {
      employerName:
        'The Extremely Long Company Name Of Greater Metropolitan Atlanta Incorporated LLC',
    });
    const bytes = await fillGADol2798(TEMPLATE, CLAIMANT, [week('2026-07-25', [long])], {
      flatten: false,
    });
    const form = (await PDFDocument.load(bytes)).getForm();
    const name = form.getTextField('Business Name').getText() ?? '';
    // Either it fits at a reduced size (full text kept) or it was truncated with
    // an ellipsis — never silently overflowing the DoNotScroll field.
    expect(name === long.employerName || name.endsWith('…')).toBe(true);
  });
});
