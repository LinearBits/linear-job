import { weekStartOf } from '@jobs/lib/format';
import { loadFormTemplate } from './templateAssets';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
  mergeFlattened,
  removeFieldsByName,
  setFittedTextField,
  tableAt,
} from '../formAdapter';
import type { FormId } from '../stateRegistry';
import { type WeekGroup, fmtFormDate } from '../workSearchEntries';

/**
 * Indiana DWD "Work Search Activity Log" (rev. 04/2024) — AcroForm adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary): single
 * landscape page, ONE week per copy with exactly three activity rows (Indiana
 * requires at least two activities per week; this is an activity log, not an
 * employer-contact grid). Mapping choices, documented because the form's
 * columns differ from the shared WorkSearchRow shape:
 * - `Claimant Name` gets the joined First MI Last. `Claimant Email` is contact
 *   info we do not model on Claimant, so it stays blank for the claimant to add
 *   after download (the form has no SSN or claimant-ID field at all).
 * - The header dates are a week RANGE: `Work Search Activity Log for Week
 *   Begnning Sunday` (the typo is the real field name) gets weekEnding − 6
 *   days and `Through Saturday` gets the weekEnding itself — Indiana benefit
 *   weeks run Sunday..Saturday, so the pipeline's Saturday week-ending maps
 *   exactly.
 * - `Choose an activity #N` renders like a dropdown label but is plain text;
 *   the official sheet expects a description such as "Applied for a job". Every
 *   eligible row is a submitted application, so it gets
 *   "Applied for a job - {typeOfWork} ({methodOfContact})".
 * - There is no dedicated result column, so the result is folded into the
 *   multiline `Contact Information...` field alongside personContacted.
 * - Field-name typos are load-bearing and copied exactly: "Begnning",
 *   "Location of Activity or Employe #2" (missing r), and three different
 *   spellings of the contact-info fields ("Phonem Email" #1, "Phone Email" #2,
 *   "Phone E-mail" #3).
 * - The `Save` / `Print Button` pushbuttons are never filled; they are removed
 *   only when flattening so they neither paint onto the frozen record nor
 *   disappear from a kept-fillable copy.
 * - No checkboxes exist on the form. Per-field DA is absent and
 *   NeedAppearances is unset, so appearances are regenerated with an embedded
 *   Helvetica after filling.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 3;
const BUTTON_FIELDS = new Set(['Save', 'Print Button']);

const HEADER_NAME = 'Claimant Name';
const HEADER_WEEK_BEGINNING = 'Work Search Activity Log for Week Begnning Sunday';
const HEADER_WEEK_THROUGH = 'Through Saturday';

/** Exact per-row field names — the numbering style and typos vary by row. */
const ROW_FIELDS = [
  {
    activity: 'Choose an activity #1',
    date: 'Date Completed #1',
    employer: 'Activity or Employer Name Entry 1',
    location: 'Location of Activity or Employer #1',
    contact: 'Contact Information, Name, Phonem Email, Web Link #1',
  },
  {
    activity: 'Choose an activity #2',
    date: 'Date Completed #2',
    employer: 'Activity or Employer Name Entry 2',
    location: 'Location of Activity or Employe #2',
    contact: 'Contact Information, Name, Phone Email, Web Link #2',
  },
  {
    activity: 'Choose an activity #3',
    date: 'Date Completed #3',
    employer: 'Activity or Employer Name Entry 3',
    location: 'Location of Activity or Employer #3',
    contact: 'Contact Information, Name, Phone E-mail, Web Link #3',
  },
] as const;

export async function fillINWorkSearchLog(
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

  const fullName = [claimant.firstName, claimant.middleInitial, claimant.lastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');

  const copies = [];
  for (const chunk of chunks) {
    const doc = await PDFDocument.load(formBytes);
    const form = doc.getForm();
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);

    setFittedTextField(form.getTextField(HEADER_NAME), fullName, helvetica);

    const block = chunk[0];
    if (block) {
      setFittedTextField(
        form.getTextField(HEADER_WEEK_BEGINNING),
        fmtFormDate(weekStartOf(block.weekEnding)),
        helvetica,
      );
      setFittedTextField(
        form.getTextField(HEADER_WEEK_THROUGH),
        fmtFormDate(block.weekEnding),
        helvetica,
      );
      block.rows.forEach((row, r) => {
        const names = tableAt(ROW_FIELDS, r);
        const activity = [
          'Applied for a job',
          row.typeOfWork.trim() ? `- ${row.typeOfWork.trim()}` : '',
          row.methodOfContact.trim() ? `(${row.methodOfContact.trim()})` : '',
        ]
          .filter(Boolean)
          .join(' ');
        const contactInfo = [
          row.personContacted.trim(),
          row.resultLong.trim() ? `Result: ${row.resultLong.trim()}` : '',
        ]
          .filter(Boolean)
          .join('; ');
        setFittedTextField(form.getTextField(names.activity), activity, helvetica);
        setFittedTextField(form.getTextField(names.date), fmtFormDate(row.contactDate), helvetica);
        setFittedTextField(form.getTextField(names.employer), row.employerName, helvetica);
        setFittedTextField(form.getTextField(names.location), row.employerAddress, helvetica);
        setFittedTextField(form.getTextField(names.contact), contactInfo, helvetica);
      });
    }

    form.updateFieldAppearances(helvetica);
    if (flatten) {
      removeFieldsByName(form, BUTTON_FIELDS);
      form.flatten();
    }
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const inAdapter: OfficialFormAdapter = {
  id: 'IN_WORK_SEARCH_LOG' as FormId,
  stateCode: 'IN',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('IN_WORK_SEARCH_LOG'),
  fill: fillINWorkSearchLog,
};
