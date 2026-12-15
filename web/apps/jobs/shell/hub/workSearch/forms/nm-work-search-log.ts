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
 * New Mexico DWS "Work Search Log — For your Personal Records" AcroForm adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary):
 * - Page 1 is instructions only (zero fields); page 2 carries all 152 fields as
 *   a flat 8-row contact table. There are NO identity fields anywhere — no
 *   name, SSN/ID, or week-ending boxes — so the claimant is accepted for the
 *   shared adapter signature but never written, and there is nothing sensitive
 *   to guard against.
 * - No week blocks either, so the layout is modeled as weeksPerCopy = 1 and
 *   rowsPerWeek = 8: each copy holds up to eight contacts of a single week
 *   (weeks stay ordered and never interleave), and each row prints its own
 *   full contact date (MM/DD/YYYY) because no week label supplies the year.
 * - Row R (1-8) text columns are Text{4R-3}..Text{4R}: Date of Contact, Type
 *   of Work, Employer/Agency Name, Person Contacted or Website URL. The last
 *   column takes the tracked contact when present, otherwise the
 *   location + application-site string — the truthful contact info an online
 *   application carries.
 * - Method ("Contact Type") and outcome ("Outcome of Work Inquiry") are
 *   per-row groups of independent checkboxes named `Check Box{n}` (the names
 *   contain a literal space; Check Box73 and Check Box110 do not exist — see
 *   the tables below). Exactly one method and at most one outcome are checked
 *   per filled row. Outcome mapping: Applied→Applied,
 *   Interview→Interview Date Set, Offer→Hired, Rejected→Not Hiring.
 *   Withdrawn has no honest outcome box and is left unchecked for the
 *   claimant to annotate by hand.
 * - All 32 text fields are multiline with an inherited auto-size Helvetica DA;
 *   appearances are regenerated with an embedded Helvetica after filling.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_COPY = 8;

function seq(start: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => start + i);
}

/** Contact Type boxes per row, ordered Email, Fax, Mail, In Person, Phone, Online, Resume. */
const METHOD_BOXES: readonly number[][] = [
  seq(33, 7),
  seq(48, 7),
  seq(63, 7),
  seq(79, 7),
  seq(94, 7),
  [109, 111, 112, 113, 114, 115, 116], // Check Box110 does not exist
  seq(125, 7),
  seq(140, 7),
];

/**
 * Outcome boxes per row, ordered Applied, No Decision, Hired, Not Hiring,
 * Pending, Interviewed, Interview Date Set, No Response from Employer.
 */
const RESULT_BOXES: readonly number[][] = [
  seq(40, 8),
  seq(55, 8),
  [70, 71, 72, 74, 75, 76, 77, 78], // Check Box73 does not exist
  seq(86, 8),
  seq(101, 8),
  seq(117, 8),
  seq(132, 8),
  seq(147, 8),
];

const METHOD_INDEX: Record<string, number> = {
  Email: 0,
  Fax: 1,
  Mail: 2,
  'In Person': 3,
  Phone: 4,
  Online: 5,
  Resume: 6,
};

const RESULT_INDEX: Record<string, number> = {
  Applied: 0, // Applied
  Interview: 6, // Interview Date Set — 'interviewing' means an interview is scheduled
  Offer: 2, // Hired
  Rejected: 3, // Not Hiring
  // Withdrawn: no honest outcome box; the group stays unchecked.
};

export async function fillNMWorkSearchLog(
  formBytes: Uint8Array,
  _claimant: Claimant,
  weeks: WeekGroup[],
  opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_COPY, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
  // Unflattened sibling copies would share field names and mirror each other's
  // values in most viewers, so multi-copy output is always flattened.
  const flatten = opts.flatten || chunks.length > 1;

  const copies = [];
  for (const chunk of chunks) {
    const doc = await PDFDocument.load(formBytes);
    const form = doc.getForm();
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);

    for (const block of chunk) {
      block.rows.forEach((row, r) => {
        const base = r * 4;
        setFittedTextField(
          form.getTextField(`Text${base + 1}`),
          fmtFormDate(row.contactDate),
          helvetica,
        );
        setFittedTextField(form.getTextField(`Text${base + 2}`), row.typeOfWork, helvetica);
        setFittedTextField(form.getTextField(`Text${base + 3}`), row.employerName, helvetica);
        setFittedTextField(
          form.getTextField(`Text${base + 4}`),
          row.personContacted || row.employerAddress,
          helvetica,
        );

        const method = METHOD_INDEX[row.methodOfContact];
        if (method !== undefined)
          form.getCheckBox(`Check Box${tableAt(tableAt(METHOD_BOXES, r), method)}`).check();
        const result = RESULT_INDEX[row.resultShort];
        if (result !== undefined)
          form.getCheckBox(`Check Box${tableAt(tableAt(RESULT_BOXES, r), result)}`).check();
      });
    }

    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const nmAdapter: OfficialFormAdapter = {
  id: 'NM_WORK_SEARCH_LOG' as FormId,
  stateCode: 'NM',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_COPY,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('NM_WORK_SEARCH_LOG'),
  fill: fillNMWorkSearchLog,
};
