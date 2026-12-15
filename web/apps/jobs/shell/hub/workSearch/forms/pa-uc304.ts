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
} from '../formAdapter';
import type { FormId } from '../stateRegistry';
import { type WeekGroup, fmtFormDate } from '../workSearchEntries';

/**
 * Pennsylvania UC-304 "Work Search Record" (L&I, REV 09-22) — one landscape
 * page covering a single benefit week (Sunday through Saturday), so
 * weeksPerCopy is 1 and rowsPerWeek is 3; weeks with more than three contacts
 * spill into extra copies repeating the same week header.
 *
 * Template anatomy (verified against the PDF's field dictionary):
 * - Week header: `Work search record for week beginning Sunday` (week-start
 *   date, derived as weekEnding − 6 days) and `through_Saturday` (the
 *   week-ending date itself). `initial here` is only for part-time claimants
 *   above the Partial Benefit Credit and is left blank.
 * - Main table, LEFT half (job applications/interviews), rows N = 1..3:
 *   `Date of application - N`, `Date of interview - N`, `Employer - N`,
 *   `Employer Contact Name - N`, `Employer Phone/Email - N`,
 *   `How did you apply for the job - N`, `Results - N`. The form has no
 *   employer-address or position-title column, so the Employer line carries
 *   "name - city, state - host" and the how-did-you-apply line carries
 *   "method - position". The Results column is ~325pt wide → resultLong.
 * - Main table, RIGHT half (non-application work-search activities,
 *   `Date of Activity - N` / `Type of Activity - N` / ... — note row 2's
 *   irregular name `Date of Activity -2`): tracked rows are always employer
 *   contacts, so the right half is left blank for hand-written activities.
 * - Exemption table (recall / union hall / RESEA / shared-work / TRA rows)
 *   never applies to tracked applications and is left blank.
 * - Footer: `First Name`, `Middle Initial` (MaxLen 1), `Last Name`. `Last
 *   four digits of Social Security Number` (MaxLen 4), `Signature` (a real
 *   /Sig digital-signature field) and `Date` (signature date) are NEVER
 *   written. The Signature field is removed before flattening — empty /Sig
 *   widgets have no appearance stream to stamp — but kept in fillable output.
 * - `RESET`/`PRINT`/`SAVE` pushbuttons (RESET would clear the form in
 *   Acrobat) are always removed.
 * - The AcroForm DA is auto-size (`/Helv 0 Tf`); setFittedTextField writes an
 *   explicit size so the tall full-width lines don't render huge, and every
 *   appearance is regenerated with an embedded Helvetica.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 3;
const REMOVED_FIELDS = new Set(['RESET', 'PRINT', 'SAVE']);
const NEVER_FILLED_ON_FLATTEN = new Set([...REMOVED_FIELDS, 'Signature']);

export async function fillPAUc304(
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

    setFittedTextField(form.getTextField('First Name'), claimant.firstName, helvetica);
    setFittedTextField(form.getTextField('Middle Initial'), claimant.middleInitial, helvetica);
    setFittedTextField(form.getTextField('Last Name'), claimant.lastName, helvetica);

    const block = chunk[0];
    if (block) {
      setFittedTextField(
        form.getTextField('Work search record for week beginning Sunday'),
        fmtFormDate(weekStartOf(block.weekEnding)),
        helvetica,
      );
      setFittedTextField(
        form.getTextField('through_Saturday'),
        fmtFormDate(block.weekEnding),
        helvetica,
      );
      block.rows.forEach((row, r) => {
        const n = r + 1;
        setFittedTextField(
          form.getTextField(`Date of application - ${n}`),
          fmtFormDate(row.contactDate),
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Employer - ${n}`),
          [row.employerName, row.employerAddress].filter(Boolean).join(' - '),
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Employer Contact Name - ${n}`),
          row.personContacted,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`How did you apply for the job - ${n}`),
          [row.methodOfContact, row.typeOfWork].filter(Boolean).join(' - '),
          helvetica,
        );
        setFittedTextField(form.getTextField(`Results - ${n}`), row.resultLong, helvetica);
      });
    }

    removeFieldsByName(form, flatten ? NEVER_FILLED_ON_FLATTEN : REMOVED_FIELDS);
    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const paAdapter: OfficialFormAdapter = {
  id: 'PA_UC304' as FormId,
  stateCode: 'PA',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('PA_UC304'),
  fill: fillPAUc304,
};
