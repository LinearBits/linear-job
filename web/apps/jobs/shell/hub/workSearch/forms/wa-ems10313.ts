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
import { type WeekGroup, fmtFormDate } from '../workSearchEntries';

/**
 * Washington EMS 10313 "Job Search Log" (ESD) — single landscape page, ONE week
 * per copy with three side-by-side contact/activity columns, so
 * weeksPerCopy = 1 and rowsPerWeek = 3; every extra block becomes another copy
 * of the page (multi-copy output is always flattened).
 *
 * CRITICAL: many field NAMES do not match their visual labels — the maps below
 * follow the verified structure, never name semantics. The worst offenders:
 * - The claimant Name blank is named "Jobsearch log for week ending
 *   MonthDayYear"; the actual week-ending blank is "job-search-week".
 * - Column contact-date blanks are named "EMPLOYER CONTACTS AND JOB SEARCH
 *   ACTIVITIES" (col 1) and "Keep this log for your records" (col 3).
 * - In the employer contact-info stack the Address line is named "Employer or
 *   business contact information*" and the City line is named "Address*".
 *
 * Mapping choices (documented because the form differs from a flat row list):
 * - Claimant name: single "(Last, First, Middle)" blank — joined as
 *   "Last, First M". The "ID or SSN" field is NEVER written.
 * - Per-column contact date uses the full MM/DD/YYYY the form asks for.
 * - Activity-kind radio: every tracked row is an employer contact, so the
 *   employer-contact option is selected (per-column export strings are
 *   inconsistent and include the "employer contract2" typo — matched exactly).
 * - The form has no Result/outcome column; the "Type of contact" radio
 *   (Application/resume | Interview | Inquiry) is the nearest analogue:
 *   rows whose result is Interview select Interview, all other submitted rows
 *   select Application/resume (the contact logged IS the application).
 * - Contact-method checkboxes map Online/Email/phone/mail/in-person onto the
 *   printed boxes; anything else checks Other and writes the free-text blank.
 * - This app stores one city-level "location - host" string, so it goes on the
 *   contact-info Address line unsplit; the City/State/Website/Phone lines stay
 *   blank rather than guessing a split (State boxes are ~20pt, 2-letter only).
 * - WorkSource-activity and Other-activity subsections are never filled — all
 *   rows are employer contacts.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 3;

const NAME_FIELD = 'Jobsearch log for week ending MonthDayYear'; // mislabeled: the Name blank
const WEEK_ENDING_FIELD = 'job-search-week';

/** Per-column (0-based slot) field names. Mislabeled names are intentional. */
const COLUMNS = [
  {
    contactDate: 'EMPLOYER CONTACTS AND JOB SEARCH ACTIVITIES', // mislabeled: col 1 contact date
    activityGroup: 'Activity',
    activityEmployerExport: 'employer contact',
    jobTitle: 'Job title or job reference number',
    employerName: 'Employer or business name',
    addressLine: 'Employer or business contact information', // mislabeled: the Address line
    typeGroup: 'Type of Contact',
    typeExports: { application: 'application resume', interview: 'Interview' },
    method: {
      inPerson: 'In-person',
      online: 'Online',
      phone: 'By phone',
      email: 'By email',
      mail: 'By mail',
      other: 'Other',
      otherText: 'other contact',
    },
  },
  {
    contactDate: 'Contact Date MMDDYYYY',
    activityGroup: 'Activity2',
    activityEmployerExport: 'employer contract2', // sic — the template's typo
    jobTitle: 'Job title or job reference number_2',
    employerName: 'Employer or business name_2',
    addressLine: 'Employer or business contact information_2',
    typeGroup: 'Type of Contact2',
    typeExports: { application: 'Application resume2', interview: 'Interview2' },
    method: {
      inPerson: 'In-person-2',
      online: 'Online-2',
      phone: 'By phone-2',
      email: 'By email-2',
      mail: 'By mail-2',
      other: 'Other-2',
      otherText: 'Other contact2',
    },
  },
  {
    contactDate: 'Keep this log for your records', // mislabeled: col 3 contact date
    activityGroup: 'Activity3',
    activityEmployerExport: 'Employer contact',
    jobTitle: 'Job title or job reference number_3',
    employerName: 'Employer or business name_3',
    addressLine: 'Employer or business contact information_3',
    typeGroup: 'Type of contact3', // lowercase c — exact template name
    typeExports: { application: 'application resume3', interview: 'Interview3' },
    method: {
      inPerson: 'In-person-3',
      online: 'Online-3',
      phone: 'By phone-3',
      email: 'By email-3',
      mail: 'By mail-3',
      other: 'Other-3',
      otherText: 'Other contact3',
    },
  },
] as const;

type MethodSlot = 'inPerson' | 'online' | 'phone' | 'email' | 'mail' | 'other';

function methodSlotFor(method: string): MethodSlot | null {
  const m = method.trim().toLowerCase();
  if (!m) return null;
  if (m === 'online') return 'online';
  if (m === 'email' || m === 'by email') return 'email';
  if (m === 'in-person' || m === 'in person') return 'inPerson';
  if (m === 'phone' || m === 'by phone') return 'phone';
  if (m === 'mail' || m === 'by mail') return 'mail';
  return 'other';
}

function joinClaimantName(claimant: Claimant): string {
  const given = [claimant.firstName, claimant.middleInitial]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' ');
  return [claimant.lastName.trim(), given].filter(Boolean).join(', ');
}

export async function fillWaEms10313(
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

    setFittedTextField(form.getTextField(NAME_FIELD), joinClaimantName(claimant), helvetica);

    const block = chunk[0];
    if (block) {
      setFittedTextField(
        form.getTextField(WEEK_ENDING_FIELD),
        fmtFormDate(block.weekEnding),
        helvetica,
      );
      block.rows.forEach((row, i) => {
        const col = tableAt(COLUMNS, i);
        setFittedTextField(
          form.getTextField(col.contactDate),
          fmtFormDate(row.contactDate),
          helvetica,
        );
        form.getRadioGroup(col.activityGroup).select(col.activityEmployerExport);
        setFittedTextField(form.getTextField(col.employerName), row.employerName, helvetica);
        setFittedTextField(form.getTextField(col.jobTitle), row.typeOfWork, helvetica);
        setFittedTextField(form.getTextField(col.addressLine), row.employerAddress, helvetica);

        const slot = methodSlotFor(row.methodOfContact);
        if (slot) {
          form.getCheckBox(col.method[slot]).check();
          if (slot === 'other') {
            setFittedTextField(
              form.getTextField(col.method.otherText),
              row.methodOfContact,
              helvetica,
            );
          }
        }

        const result = row.resultShort.trim().toLowerCase();
        if (result) {
          form
            .getRadioGroup(col.typeGroup)
            .select(
              result === 'interview' ? col.typeExports.interview : col.typeExports.application,
            );
        }
      });
    }

    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const waAdapter: OfficialFormAdapter = {
  id: 'WA_EMS10313' as FormId,
  stateCode: 'WA',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('WA_EMS10313'),
  fill: fillWaEms10313,
};
