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
 * Georgia DOL-2798 "Weekly Work Search Record" (GDOL, Rev. 01-24) AcroForm
 * adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary): a single
 * landscape page holding ONE week's record as exactly three activity blocks —
 * GDOL requires three work-search activities per week and the sheet has no
 * week-ending field, so the week is implied by the sheet itself. This adapter
 * therefore models weeksPerCopy = 1 and rowsPerWeek = 3: every layout block
 * becomes its own page copy, a week with more than three activities spills onto
 * additional full copies, and each row's own full contact date
 * ("Date of Contact", MM/DD/YYYY — no week label exists to imply the year) is
 * what anchors the printed page in time.
 *
 * Field naming: block 1 uses bare names; blocks 2 and 3 append "_2" / "_3" to
 * the same base names. Header has a single full-name "NAME" field (first + MI +
 * last joined) and a "SOCIAL SECURITY NUMBER" field that is NEVER written.
 * "Phone Number[_n]" (employer phone) and "Person Contacted ..." print blank
 * unless tracked — blank is the honest "unknown". "Other Explain[_n]" is left
 * empty because the "Other" activity box is never checked by this adapter.
 *
 * Checkboxes (all 48 use export value /On; pdf-lib's check() sets /V and /AS
 * from the widget's on-state):
 * - ACTIVITY (check all that apply): every row this app exports is a submitted
 *   job application, so "Applied for a Job[_n]" is always checked.
 * - METHOD OF CONTACT says "check one" but ships as four independent
 *   checkboxes, so single-selection is enforced here: the row's method maps to
 *   exactly one of Internet/InPerson/Email/Telephone (unmappable values check
 *   nothing).
 * - TYPE OF CONTACT: each row records the original application submission — a
 *   new contact, never a follow-up — so "New[_n]" is checked.
 * - OUTCOME (check all that apply): only the strongest outcome the tracker
 *   actually knows is checked (Applied -> "Application Accepted",
 *   Interview -> "Interview", Offer -> "Job Offer"). Rejected/withdrawn rows
 *   check nothing — the form offers no negative-outcome box and the omission
 *   is the honest record.
 *
 * Footer: "Signature" is a real /FT /Sig digital-signature field with no
 * appearance stream — it is never filled, and it is removed before flattening
 * (pdf-lib cannot flatten an appearance-less signature widget; the claimant
 * signs the printed page by hand). The "Date" signature-date field is also
 * never written, per the shared identity policy.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 3;
const SIGNATURE_FIELDS = new Set(['Signature']);

/** Block-suffix naming: bare for block 1, "_2"/"_3" for blocks 2 and 3. */
function fieldName(base: string, n: number): string {
  return n === 1 ? base : `${base}_${n}`;
}

const METHOD_BOX: Readonly<Record<string, string>> = {
  online: 'Internet',
  internet: 'Internet',
  email: 'Email',
  telephone: 'Telephone',
  phone: 'Telephone',
  'in person': 'InPerson',
  'in-person': 'InPerson',
  inperson: 'InPerson',
};

const RESULT_BOX: Readonly<Record<string, string>> = {
  applied: 'Application Accepted',
  interview: 'Interview',
  offer: 'Job Offer',
};

export async function fillGADol2798(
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

    setFittedTextField(form.getTextField('NAME'), fullName, helvetica);

    // One block per copy (WEEKS_PER_COPY = 1); its rows land in activity
    // blocks 1..3 of this page.
    chunk.forEach((block) => {
      block.rows.forEach((row, r) => {
        const n = r + 1;
        setFittedTextField(
          form.getTextField(fieldName('Date of Contact', n)),
          fmtFormDate(row.contactDate),
          helvetica,
        );
        setFittedTextField(
          form.getTextField(fieldName('Business Name', n)),
          row.employerName,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(fieldName('Business AddressWebsite', n)),
          row.employerAddress,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(fieldName('Job TitleJob Requisition Number', n)),
          row.typeOfWork,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(fieldName('Person Contacted Name or Email Address if applicable', n)),
          row.personContacted,
          helvetica,
        );

        form.getCheckBox(fieldName('Applied for a Job', n)).check();
        form.getCheckBox(fieldName('New', n)).check();

        const methodBox = METHOD_BOX[row.methodOfContact.trim().toLowerCase()];
        if (methodBox) form.getCheckBox(fieldName(methodBox, n)).check();

        const resultBox = RESULT_BOX[row.resultShort.trim().toLowerCase()];
        if (resultBox) form.getCheckBox(fieldName(resultBox, n)).check();
      });
    });

    form.updateFieldAppearances(helvetica);
    if (flatten) {
      removeFieldsByName(form, SIGNATURE_FIELDS);
      form.flatten();
    }
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const gaAdapter: OfficialFormAdapter = {
  id: 'GA_DOL2798' as FormId,
  stateCode: 'GA',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('GA_DOL2798'),
  fill: fillGADol2798,
};
