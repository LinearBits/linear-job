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
 * WorkForce West Virginia "Work Search Activity Log" (Rev. 02.26) AcroForm
 * adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary): two
 * landscape pages, 136 flat fields, laid out as four identical "Work Search
 * Activity" BLOCKS (two per page) — one activity per block, not a row grid.
 * WorkForce WV requires four work-search activities per week, so one copy of
 * the template records exactly one week: weeksPerCopy = 1 and rowsPerWeek = 4.
 * There is no week-ending field anywhere; each block's own "Date" (the day the
 * activity was performed, MM/DD/YYYY — nothing else on the page supplies the
 * year) anchors the record in time, and a week with more than four activities
 * spills onto an additional full copy.
 *
 * Header (repeated on both pages): page 1 carries `Date-1` / `Claimant Name-1`
 * / `CID-1`; page 2 carries `Date-3` / `Claimant Name-3` / `CID-3`. `Date-1`
 * and `Date-3` are SHARED single fields — each doubles as the page-header date
 * and activity 1's / activity 3's block date. Both Claimant Name fields get
 * the same joined "First MI Last". CID is the WV Claimant ID and is treated
 * like an SSN: `CID-1` / `CID-3` are NEVER written.
 *
 * Block naming is irregular. Activity 1..4 checkbox families suffix the base
 * name with '' / '-0' / '-1' / '-2' — EXCEPT `Training Services` (runs
 * unsuffixed/-1/-3/-5; never checked here, listed only to warn maintainers)
 * and the two "Other (specify)" families (method: `Other specify`/-1/-3/-5,
 * proof: `Other specify-0`/-2/-4/-6; neither is used). Employer text columns
 * use -1..-4 (`Name-N`, `Contact Person-N`, `Address Line 1-N`/`2-N`,
 * `Phone Number-N`, multiline `URL-N`) except employer email: `Email-01`,
 * `Email-02`, `Email-3`, `Email-4`. COLLISION TRAP: bare `Email` / `Email-0` /
 * `Email-1` / `Email-2` are Method-of-Contact CHECKBOXES — checkbox `Email-1`
 * belongs to activity 3 while TEXT `Email-3` is activity 3's employer email,
 * so the suffix does not identify the same block across the two families.
 *
 * Column mapping per activity: contact date -> the block Date; employer name
 * -> `Name-N`, with the position sought appended in parentheses because the
 * form has no job-title column and `Name-N` is free text wide enough (~257pt)
 * to carry both honestly; address -> `Address Line 1-N` (the app tracks a
 * single "City, ST - host" line, so line 2 stays blank); person contacted ->
 * `Contact Person-N` (blank unless tracked). Employer `Phone Number-N`,
 * employer email and the multiline `URL-N` are untracked data and print blank
 * — blank is the honest "unknown".
 *
 * Checkboxes (all 105 use export state /On; pdf-lib's check() reads the
 * widget's on-state, so nothing assumes /Yes): every row this app exports is a
 * submitted job application, so ACTIVITY CATEGORY checks "Job
 * Application/Referral"; METHOD OF CONTACT maps the row's method to exactly
 * one of Online/Website, Phone, Email, Mail, In-Person or Virtual Meeting
 * (unmappable values check nothing). PROOF OBTAINED is left entirely
 * unchecked: the tracker cannot vouch for which physical documentation the
 * claimant retained, and a guessed proof on a signed record would be
 * fabrication — the claimant ticks their own proof boxes after printing. The
 * form has no result-of-contact column, so row results are not representable
 * on this template.
 *
 * No signature, SSN, print or reset fields exist, so nothing is removed
 * before flattening. Text-field DAs are auto-size Helvetica; appearances are
 * regenerated with an embedded Helvetica after filling.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 4;

/** Checkbox suffix for activities 1..4 (Training Services / Other specify excluded — unused). */
const ACTIVITY_SUFFIX = ['', '-0', '-1', '-2'] as const;
/** Date-1/Date-3 double as the page-1/page-2 header dates. */
const DATE_FIELDS = ['Date-1', 'Date-2', 'Date-3', 'Date-4'] as const;

const METHOD_BOX: Readonly<Record<string, string>> = {
  online: 'OnlineWebsite',
  internet: 'OnlineWebsite',
  website: 'OnlineWebsite',
  'online/website': 'OnlineWebsite',
  phone: 'Phone',
  telephone: 'Phone',
  email: 'Email',
  mail: 'Mail',
  'in person': 'InPerson',
  'in-person': 'InPerson',
  inperson: 'InPerson',
  virtual: 'Virtual Meeting',
  'virtual meeting': 'Virtual Meeting',
};

/** `Name-N` free text: employer plus the position sought (no job-title column exists). */
function activityName(row: WorkSearchRow): string {
  const name = row.employerName.trim();
  const title = row.typeOfWork.trim();
  if (!title) return name;
  return name ? `${name} (${title})` : title;
}

export async function fillWVWorkSearchLog(
  formBytes: Uint8Array,
  claimant: Claimant,
  weeks: WeekGroup[],
  opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_WEEK, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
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

    setFittedTextField(form.getTextField('Claimant Name-1'), fullName, helvetica);
    setFittedTextField(form.getTextField('Claimant Name-3'), fullName, helvetica);

    // One block per copy (WEEKS_PER_COPY = 1); its rows land in activity
    // blocks 1..4 across the copy's two pages.
    chunk.forEach((block) => {
      block.rows.forEach((row, r) => {
        setFittedTextField(
          form.getTextField(tableAt(DATE_FIELDS, r)),
          fmtFormDate(row.contactDate),
          helvetica,
        );
        setFittedTextField(form.getTextField(`Name-${r + 1}`), activityName(row), helvetica);
        setFittedTextField(
          form.getTextField(`Contact Person-${r + 1}`),
          row.personContacted,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Address Line 1-${r + 1}`),
          row.employerAddress,
          helvetica,
        );

        form.getCheckBox(`Job ApplicationReferral${ACTIVITY_SUFFIX[r]}`).check();
        const methodBox = METHOD_BOX[row.methodOfContact.trim().toLowerCase()];
        if (methodBox) form.getCheckBox(`${methodBox}${ACTIVITY_SUFFIX[r]}`).check();
      });
    });

    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const wvAdapter: OfficialFormAdapter = {
  id: 'WV_WORK_SEARCH_LOG' as FormId,
  stateCode: 'WV',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('WV_WORK_SEARCH_LOG'),
  fill: fillWVWorkSearchLog,
};
