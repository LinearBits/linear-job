import { loadFormTemplate } from './templateAssets';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
  mergeFlattened,
  setFittedTextField,
} from '../formAdapter';
import type { FormId } from '../stateRegistry';
import { type WeekGroup, type IsoDate, isoDateFields } from '../workSearchEntries';

/**
 * New York WS 5 (01/26) "Work Search Record" (NYS DOL) AcroForm adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary): two
 * landscape pages — page 1 carries all 83 fields (all plain text, no
 * checkboxes or signatures), page 2 is instructions only. One copy covers
 * exactly ONE week, so this adapter models weeksPerCopy = 1 and
 * rowsPerWeek = 5 (the five-row "Businesses/Employers Contacted" table); a
 * week with more than five contacts spills onto additional full copies that
 * repeat the same week-ending date.
 *
 * Field naming is misleading and inherited from a recycled template:
 * - `CurrentDate_Current{MM,DD,YY}` is the "For Week Ending" header date
 *   (NY benefit weeks end SUNDAY). Comb boxes: MM/DD are MaxLen 2, YY is
 *   MaxLen 4 and takes the full 4-digit year despite the "YY" name.
 * - `Grievance_DateList_RowN{DateMM,DateDD,DateYY}` for N = 1..5 are the
 *   contact-date combs of employer-table rows 1..5; N = 6..10 belong to the
 *   "Other Work Search Activities" table (rows 1..5).
 * - `Employment_JobSearchRecord_RowN*` are the employer-table text cells;
 *   the row's date lives in the Grievance_DateList combs above, not here.
 *
 * Column mapping: PositionApplied <- typeOfWork, BusinessName <- employerName,
 * PersonContactedNameTitle <- personContacted (blank unless tracked — blank is
 * the honest "unknown"), MethodOfContact <- methodOfContact (free text, the
 * form suggests in person/phone/fax/email/web), ContactInformation <-
 * employerAddress (the form's only address-like column: "address/phone/email/
 * URL/fax for the method used"), Result <- resultShort (the column is 111pt —
 * too narrow for the long phrasing).
 *
 * The "Other Work Search Activities" table (`Grievance_ActionList_Row1..5Action`
 * plus the Row6..10 date combs) is left blank: every row this app exports is a
 * direct employer contact, which belongs in the employer table.
 *
 * Identity policy: Contact_LastName / Contact_FirstName only (no MI box exists,
 * so a middle initial is appended to the first name). The NYS ID combs
 * (Contact_NYIDNumber1..9) and last-4-SSN combs (Contact_SSN6..9) are NEVER
 * written — the claimant adds their own ID after download.
 *
 * The template's /DA references non-embedded ArialMT, so after filling every
 * appearance is regenerated with an embedded Helvetica.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 5;

/** Split 'YYYY-MM-DD' into the zero-padded comb-box parts (4-digit year). */
function dateParts(date: IsoDate): { mm: string; dd: string; yyyy: string } {
  const [yyyy, mm, dd] = isoDateFields(date);
  return { mm, dd, yyyy };
}

export async function fillNYWs5(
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

  const firstName = [claimant.firstName, claimant.middleInitial]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');

  const copies = [];
  for (const chunk of chunks) {
    const doc = await PDFDocument.load(formBytes);
    const form = doc.getForm();
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);

    setFittedTextField(form.getTextField('Contact_LastName'), claimant.lastName, helvetica);
    setFittedTextField(form.getTextField('Contact_FirstName'), firstName, helvetica);

    // One block per copy (WEEKS_PER_COPY = 1): its week-ending Sunday goes in
    // the header combs and its rows land in employer-table rows 1..5.
    chunk.forEach((block) => {
      const we = dateParts(block.weekEnding);
      setFittedTextField(form.getTextField('CurrentDate_CurrentMM'), we.mm, helvetica);
      setFittedTextField(form.getTextField('CurrentDate_CurrentDD'), we.dd, helvetica);
      setFittedTextField(form.getTextField('CurrentDate_CurrentYY'), we.yyyy, helvetica);

      block.rows.forEach((row, r) => {
        const n = r + 1;
        const contact = dateParts(row.contactDate);
        setFittedTextField(
          form.getTextField(`Grievance_DateList_Row${n}DateMM`),
          contact.mm,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Grievance_DateList_Row${n}DateDD`),
          contact.dd,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Grievance_DateList_Row${n}DateYY`),
          contact.yyyy,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Employment_JobSearchRecord_Row${n}PositionApplied`),
          row.typeOfWork,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Employment_JobSearchRecord_Row${n}BusinessName`),
          row.employerName,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Employment_JobSearchRecord_Row${n}PersonContactedNameTitle`),
          row.personContacted,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Employment_JobSearchRecord_Row${n}MethodOfContact`),
          row.methodOfContact,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Employment_JobSearchRecord_Row${n}ContactInformation`),
          row.employerAddress,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Employment_JobSearchRecord_Row${n}Result`),
          row.resultShort,
          helvetica,
        );
      });
    });

    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const nyAdapter: OfficialFormAdapter = {
  id: 'NY_WS5' as FormId,
  stateCode: 'NY',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('NY_WS5'),
  fill: fillNYWs5,
};
