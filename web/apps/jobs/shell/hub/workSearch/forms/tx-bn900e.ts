import { weekStartOf } from '@jobs/lib/format';
import { loadFormTemplate } from './templateAssets';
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
import type { FormId } from '../stateRegistry';
import { type WeekGroup, type WorkSearchRow, fmtFormDate } from '../workSearchEntries';

/**
 * Texas BN900E "Work Search Log" (TWC, rev 10-12-23) — AcroForm adapter.
 *
 * Template anatomy (verified against the repaired asset's field dictionary):
 * one landscape page holding ONE benefit week of five activity rows, so
 * weeksPerCopy = 1 / rowsPerWeek = 5 and multi-week output is one page per
 * week. Field names are copied byte-exact from the PDF: several carry double
 * spaces ('Enter Job Type  - 2', 'Enter Name of Organization  - 2',
 * 'Enter Name of Organization  4', mail checkbox '  - 4'), row 1 mostly lacks
 * a '- 1' suffix, and the fax checkboxes for rows 2-5 omit the space before
 * the number ('... by fax -2').
 *
 * Mapping decisions (chosen to read honestly on the printed page):
 * - 'Enter Claimant Name' is a single full-name box — First MI Last joined.
 * - The week pair 'Enter Week Of' / 'Enter End Date' gets the benefit week's
 *   start (week ending minus six days) and the week-ending date.
 * - Per-row 'Enter Date of Job Search Activity' gets the full contact date
 *   (MM/DD/YYYY — the page carries only one week, but a full date is the
 *   clearest legal record).
 * - 'Enter Work Search Activity' gets row.methodOfContact; when the method is
 *   Email the row's "contacted by email" checkbox is also ticked (the only
 *   contact-method checkbox our data can vouch for — mail/fax stay blank).
 * - Results are checkbox-driven: Applied -> "Filed an Application",
 *   Rejected -> "Not Hired", anything else recorded (Interview / Offer /
 *   Withdrawn) -> the "Other" checkbox with resultLong in 'Enter Other Job
 *   Result - N'. 'Enter Start Date if Hired' is never written — this app
 *   tracks no hire dates.
 * - This app stores city-level locations only, so the combined
 *   location + application-host string goes in 'Enter City, State, Zip Code'
 *   and the street-address column stays blank.
 * - Never written: the 3-part SSN boxes, 'Enter Number of Required Searches'
 *   (assigned by TWC on the claimant's determination letter), every phone/fax
 *   number sub-field, per-row email-address boxes, and the stray
 *   'Enter the result of your job search' field parked in the Results header
 *   band.
 *
 * The bundled asset is a REPAIRED, scrubbed copy of the TWC download: the
 * repair dropped the original's redundant wide 'Enter Social Security Number'
 * overlay and restored '/Yes' on-state appearance streams on all 35
 * checkboxes. See ../research/repair-adj034f.py lineage notes.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 5;

const NAME = 'Enter Claimant Name';
const WEEK_START = 'Enter Week Of';
const WEEK_END = 'Enter End Date';

interface RowFieldNames {
  date: string;
  activity: string;
  jobType: string;
  orgName: string;
  cityStateZip: string;
  person: string;
  cbEmail: string;
  cbNotHired: string;
  cbApplied: string;
  cbOther: string;
  otherResult: string;
}

/** Byte-exact per-row field names — the template's suffixes are irregular. */
const ROW_FIELDS: readonly RowFieldNames[] = [
  {
    date: 'Enter Date of Job Search Activity',
    activity: 'Enter Work Search Activity',
    jobType: 'Enter Job Type',
    orgName: 'Enter Name of Organization - 1',
    cityStateZip: 'Enter City, State, Zip Code - Organization 1',
    person: 'Enter Name of Person Contacted - Organization 1',
    cbEmail: 'Click this checkbox if you contacted organization by email',
    cbNotHired: 'Click This Checkbox If Not Hired - 1',
    cbApplied: 'Click this Checkbox if You Filed an Application - 1',
    cbOther: 'Click this checkbox to tell us about other job result',
    otherResult: 'Enter Other Job Result - 1',
  },
  {
    date: 'Enter Date of Job Search Activity - 2',
    activity: 'Enter Work Search Activity - 2',
    jobType: 'Enter Job Type  - 2',
    orgName: 'Enter Name of Organization  - 2',
    cityStateZip: 'Enter City, State, Zip Code - Organization 2',
    person: 'Enter Name of Person Contacted - Organization 2',
    cbEmail: 'Click this checkbox if you contacted organization by email - 2',
    cbNotHired: 'Click This Checkbox If Not Hired - 2',
    cbApplied: 'Click this Checkbox if You Filed an Application - 2',
    cbOther: 'Click the Other Checkbox to tell us about a different job result - 2',
    otherResult: 'Enter Other Job Result - 2',
  },
  {
    date: 'Enter Date of Job Search Activity - 3',
    activity: 'Enter Work Search Activity - 3',
    jobType: 'Enter Job Type - 3',
    orgName: 'Enter Name of Organization - 3',
    cityStateZip: 'Enter City, State, Zip Code - Organization 3',
    person: 'Enter Name of Person Contacted - Organization 3',
    cbEmail: 'Click this checkbox if you contacted organization by email - 3',
    cbNotHired: 'Click This Checkbox If Not Hired - 3',
    cbApplied: 'Click this Checkbox if You Filed an Application - 3',
    cbOther: 'Click the Other Checkbox to tell us about a different job result - 3',
    otherResult: 'Enter Other Job Result - 3',
  },
  {
    date: 'Enter Date of Job Search Activity - 4',
    activity: 'Enter Work Search Activity - 4',
    jobType: 'Enter Job Type - 4',
    orgName: 'Enter Name of Organization  4',
    cityStateZip: 'Enter City, State, Zip Code - Organization 4',
    person: 'Enter Name of Person Contacted - Organization 4',
    cbEmail: 'Click this checkbox if you contacted organization by email - 4',
    cbNotHired: 'Click This Checkbox If Not Hired - 4',
    cbApplied: 'Click this Checkbox if You Filed an Application - 4',
    cbOther: 'Click the Other Checkbox to tell us about a different job result - 4',
    otherResult: 'Enter Other Job Result - 4',
  },
  {
    date: 'Enter Date of Job Search Activity - 5',
    activity: 'Enter Work Search Activity - 5',
    jobType: 'Enter Job Type - 5',
    orgName: 'Enter Name of Organization - 5',
    cityStateZip: 'Enter City, State, Zip Code - Organization 5',
    person: 'Enter Name of Person Contacted - Organization 5',
    cbEmail: 'Click this checkbox if you contacted organization by email - 5',
    cbNotHired: 'Click This Checkbox If Not Hired - 5',
    cbApplied: 'Click Checkbox if You Filed an Application - 5',
    cbOther: 'Click the Other Checkbox to tell us about a different job result - 5',
    otherResult: 'Enter Other Job Result - 5',
  },
];

function joinName(claimant: Claimant): string {
  return [claimant.firstName, claimant.middleInitial, claimant.lastName]
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');
}

export async function fillTXBn900e(
  formBytes: Uint8Array,
  claimant: Claimant,
  weeks: WeekGroup[],
  opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const chunks = chunkIntoForms(layoutBlocks(weeks, ROWS_PER_WEEK), WEEKS_PER_COPY);
  // Unflattened sibling copies would share field names and mirror each other's
  // values in most viewers, so multi-copy output is always flattened.
  const flatten = opts.flatten || chunks.length > 1;

  const copies = [];
  for (const chunk of chunks) {
    const doc = await PDFDocument.load(formBytes);
    const form = doc.getForm();
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);

    setFittedTextField(form.getTextField(NAME), joinName(claimant), helvetica);

    const block = chunk[0];
    if (block) {
      setFittedTextField(
        form.getTextField(WEEK_START),
        fmtFormDate(weekStartOf(block.weekEnding)),
        helvetica,
      );
      setFittedTextField(form.getTextField(WEEK_END), fmtFormDate(block.weekEnding), helvetica);

      block.rows.forEach((row, r) => {
        const names = tableAt(ROW_FIELDS, r);
        setFittedTextField(form.getTextField(names.date), fmtFormDate(row.contactDate), helvetica);
        setFittedTextField(form.getTextField(names.activity), row.methodOfContact, helvetica);
        setFittedTextField(form.getTextField(names.jobType), row.typeOfWork, helvetica);
        setFittedTextField(form.getTextField(names.orgName), row.employerName, helvetica);
        setFittedTextField(form.getTextField(names.cityStateZip), row.employerAddress, helvetica);
        setFittedTextField(form.getTextField(names.person), row.personContacted, helvetica);
        if (row.methodOfContact === 'Email') form.getCheckBox(names.cbEmail).check();
        applyResult(form, names, row, helvetica);
      });
    }

    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

function applyResult(
  form: import('pdf-lib').PDFForm,
  names: RowFieldNames,
  row: WorkSearchRow,
  helvetica: import('pdf-lib').PDFFont,
): void {
  switch (row.resultShort) {
    case '':
      break;
    case 'Applied':
      form.getCheckBox(names.cbApplied).check();
      break;
    case 'Rejected':
      form.getCheckBox(names.cbNotHired).check();
      break;
    default:
      // Interview / Offer / Withdrawn (and any future status) have no dedicated
      // checkbox — record them honestly under "Other" with the full phrasing.
      form.getCheckBox(names.cbOther).check();
      setFittedTextField(
        form.getTextField(names.otherResult),
        row.resultLong || row.resultShort,
        helvetica,
      );
  }
}

export const txAdapter: OfficialFormAdapter = {
  id: 'TX_BN900E' as FormId,
  stateCode: 'TX',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('TX_BN900E'),
  fill: fillTXBn900e,
};
