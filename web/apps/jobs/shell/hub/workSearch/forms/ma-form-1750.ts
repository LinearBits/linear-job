import { weekStartOf } from '@jobs/lib/format';
import { loadFormTemplate } from './templateAssets';
import type { FormId } from '../stateRegistry';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
  mergeFlattened,
  setFittedTextField,
  tableAt,
} from '../formAdapter';
import {
  type WeekGroup,
  type WorkSearchRow,
  fmtFormDate,
  fmtShortDate,
} from '../workSearchEntries';

/**
 * Massachusetts Form 1750 "Work Search Activity Log" (DUA, Rev. 09-03-19) —
 * one landscape page holding ONE week block of exactly three contact rows, so
 * weeksPerCopy = 1 / rowsPerWeek = 3 and multi-week output is one page copy per
 * week (spill weeks repeat the same week dates on a fresh copy).
 *
 * Template anatomy (verified against the PDF's field dictionary): the field
 * names are Word-export garbage and INCONSISTENT across rows, so every mapping
 * below is by exact literal name from the ROW_FIELDS table — never derived.
 * - Header: `Name` is a single full-name field (First MI Last joined).
 *   `mant ID` is the Claimant ID and is NEVER written (identity policy: name
 *   fields only).
 * - Week dates: `Text3` = week-starting Sunday, `Text4` = week-ending Saturday.
 *   The Sunday is derived as weekEnding − 6 days, matching the state's
 *   Saturday-ending benefit week.
 * - Each row: date / position / employer name+address+website (one combined
 *   cell — employerName and employerAddress joined with " - ") / results text
 *   (148pt wide, so resultLong) / a "Person contacted" sub-row.
 * - Checkboxes (all simple /Off|/On): the method-of-contact box matching
 *   row.methodOfContact is checked, and "Submitted job application" is checked
 *   on every filled row — eligibility upstream admits only rows derived from a
 *   submitted application, so it is always truthful.
 * - Left blank deliberately: pay rate, contact phone/email, the "Other"
 *   action write-ins (`i`/`cat`/`cat_2`), the remaining action checkboxes
 *   (no tracked data backs them), and the stray 21x14pt artifact field that
 *   overlays the "#1" row-number cell.
 * - AcroForm DA is auto-size Helvetica and NeedAppearances is unset, so every
 *   appearance is regenerated with an embedded Helvetica after filling.
 * - The shipped template stores `Job fair_2` as /On (a leftover of the state's
 *   Word export), so every checkbox is unchecked before the intended ones are
 *   set — a pre-checked action the claimant never claimed must not print.
 *
 * The bundled asset mirrors the identical revision served by mass.gov (whose
 * edge blocks non-browser clients), sourced from MassHire Merrimack Valley —
 * an official state workforce partner. Clean template: no repair needed.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 3;

type MethodKey = 'online' | 'phone' | 'email' | 'mail' | 'in person';

interface RowFieldNames {
  date: string;
  position: string;
  employer: string;
  results: string;
  personContacted: string;
  method: Record<MethodKey, string>;
  submittedApplication: string;
}

/** Exact field names per row — they differ arbitrarily between rows. */
const ROW_FIELDS: readonly [RowFieldNames, RowFieldNames, RowFieldNames] = [
  {
    date: 'Date1',
    position: 'Position1',
    employer: 'Employer name and addressEmployer website1',
    results: 'ResultsOnl ne Phone Emai Mai In Person',
    personContacted: 'Person contacted',
    method: { online: 'Onl', phone: 'Phone', email: 'Emai', mail: 'Mai', 'in person': 'In Person' },
    submittedApplication: 'Submitted',
  },
  {
    date: '2',
    position: 'Text5',
    employer: 'Text7',
    results: 'Onl ne Phone Emai Mai In person',
    personContacted: 'Person contacted_2',
    method: {
      online: 'Onl_2',
      phone: 'Phone_2',
      email: 'Emai_2',
      mail: 'Mai_2',
      'in person': 'In person',
    },
    submittedApplication: 'Submitted job appl',
  },
  {
    date: '3',
    position: 'Text8',
    employer: 'Text10',
    results: 'Onl ne Phone Email Mail In person',
    personContacted: 'Person contacted_3',
    method: {
      online: 'Onl_3',
      phone: 'Phone_3',
      email: 'Email',
      mail: 'Mail',
      'in person': 'In person_2',
    },
    submittedApplication: 'Submitted job appl_2',
  },
];

function methodKeyOf(method: string): MethodKey | null {
  const key = method.trim().toLowerCase().replace(/[-_]+/g, ' ');
  return key === 'online' ||
    key === 'phone' ||
    key === 'email' ||
    key === 'mail' ||
    key === 'in person'
    ? key
    : null;
}

function employerCell(row: WorkSearchRow): string {
  return [row.employerName, row.employerAddress].filter(Boolean).join(' - ');
}

export async function fillMAForm1750(
  formBytes: Uint8Array,
  claimant: Claimant,
  weeks: WeekGroup[],
  opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, PDFCheckBox, StandardFonts } = await import('pdf-lib');
  const chunks = chunkIntoForms(layoutBlocks(weeks, ROWS_PER_WEEK), WEEKS_PER_COPY);
  // Unflattened sibling copies would share field names and mirror each other's
  // values in most viewers, so multi-copy output is always flattened.
  const flatten = opts.flatten || chunks.length > 1;

  const copies = [];
  for (const chunk of chunks) {
    const doc = await PDFDocument.load(formBytes);
    const form = doc.getForm();
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);

    // Scrub stored on-states (`Job fair_2` ships pre-checked) before filling.
    for (const field of form.getFields()) {
      if (field instanceof PDFCheckBox) field.uncheck();
    }

    const fullName = [claimant.firstName, claimant.middleInitial, claimant.lastName]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' ');
    setFittedTextField(form.getTextField('Name'), fullName, helvetica);

    const block = chunk[0];
    if (block) {
      setFittedTextField(
        form.getTextField('Text3'),
        fmtFormDate(weekStartOf(block.weekEnding)),
        helvetica,
      );
      setFittedTextField(form.getTextField('Text4'), fmtFormDate(block.weekEnding), helvetica);

      block.rows.forEach((row, r) => {
        const f = tableAt(ROW_FIELDS, r);
        setFittedTextField(form.getTextField(f.date), fmtShortDate(row.contactDate), helvetica);
        setFittedTextField(form.getTextField(f.position), row.typeOfWork, helvetica);
        setFittedTextField(form.getTextField(f.employer), employerCell(row), helvetica);
        setFittedTextField(form.getTextField(f.results), row.resultLong, helvetica);
        setFittedTextField(form.getTextField(f.personContacted), row.personContacted, helvetica);

        const methodKey = methodKeyOf(row.methodOfContact);
        if (methodKey) form.getCheckBox(f.method[methodKey]).check();
        form.getCheckBox(f.submittedApplication).check();
      });
    }

    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const maAdapter: OfficialFormAdapter = {
  id: 'MA_FORM_1750' as FormId,
  stateCode: 'MA',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('MA_FORM_1750'),
  fill: fillMAForm1750,
};
