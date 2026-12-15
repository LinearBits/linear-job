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
import { type WeekGroup, fmtFormDate, fmtShortDate } from '../workSearchEntries';

/**
 * Michigan UIA 1583 "Record of Work Search" (UIA) AcroForm adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary):
 * - Page 1 is instructions only, with no fields; all 52 fields live on page 2
 *   (landscape), the actual record.
 * - Header: `Name` (single full-name field — First MI Last joined), nine
 *   single-char SSN comb boxes `SSN1..SSN9` (never written), and a
 *   `Mail/Fax Date` mailing-date line (left for the claimant, like a
 *   date-signed field).
 * - Two week blocks per copy, two contact rows per block. Global rows 1..4:
 *   block k (1-based) owns rows 2(k-1)+1 .. 2k. Week-ending fields are
 *   `Week 1 Date` / `Week 2 Date`; per-row date fields are lowercase
 *   `week 1a`,`week 1b`,`week 2a`,`week 2b`. Employer names are
 *   `Name of Employer 1` (space before the digit on row 1 only!) then
 *   `Name of Employer2/3/4`; address/phone/website is `Contact Information1..4`.
 * - Method of Contact is checkbox-only: per row `Check Box{n}a..f` with
 *   a=In Person, b=Mail, c=Telephone, d=Fax, e=Internet, f=Other (on-state
 *   `/Yes`). Rows derived by this app are online/email contacts, both checked
 *   as Internet — the closest truthful option on a form with no Email box.
 *   Unrecognized non-empty methods fall back to Other.
 * - No person-contacted, position, or result columns exist, so those row
 *   values are not printed.
 * - Footer `Date` (signature date) and `Phone` are never written; the
 *   Signature line has no form field at all.
 * - The `Reset` push button is removed before flattening so it cannot be
 *   painted into flattened output.
 * - No field carries its own /DA and the AcroForm default is auto-size, which
 *   renders huge text in the ~38pt-tall multiline employer/address boxes —
 *   setFittedTextField pins every written field to a fitted <=9pt Helvetica DA
 *   and appearances are regenerated with an embedded Helvetica.
 *
 * The bundled asset is a REPAIRED copy of the state download: the original is
 * AES-encrypted (pdf-lib cannot parse it), so the asset is a decrypted pypdf
 * rebuild, post-patched to give all 24 checkboxes real /AP on-states.
 */

const WEEKS_PER_COPY = 2;
const ROWS_PER_WEEK = 2;
const REMOVED_FIELDS = new Set(['Reset']);

/** Row 1's employer field name has a space before the digit; rows 2-4 do not. */
function employerFieldName(n: number): string {
  return n === 1 ? 'Name of Employer 1' : `Name of Employer${n}`;
}

/**
 * Map a free-text method of contact onto the form's a..f checkbox column.
 * Returns null for blank methods (nothing is checked — blank is the honest
 * "unknown").
 */
function methodCheckboxSuffix(method: string): string | null {
  const m = method.trim().toLowerCase();
  if (!m) return null;
  if (m.includes('person')) return 'a';
  if (m.includes('fax')) return 'd';
  if (
    m.includes('email') ||
    m.includes('e-mail') ||
    m.includes('online') ||
    m.includes('internet') ||
    m.includes('web')
  ) {
    return 'e';
  }
  if (m.includes('mail')) return 'b';
  if (m.includes('phone') || m.includes('tel') || m.includes('call')) return 'c';
  return 'f';
}

export async function fillMiUia1583(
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

    const fullName = [claimant.firstName, claimant.middleInitial, claimant.lastName]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' ');
    setFittedTextField(form.getTextField('Name'), fullName, helvetica);

    chunk.forEach((block, b) => {
      setFittedTextField(
        form.getTextField(`Week ${b + 1} Date`),
        fmtFormDate(block.weekEnding),
        helvetica,
      );
      block.rows.forEach((row, r) => {
        const n = b * ROWS_PER_WEEK + r + 1;
        setFittedTextField(
          form.getTextField(`week ${b + 1}${r === 0 ? 'a' : 'b'}`),
          fmtShortDate(row.contactDate),
          helvetica,
        );
        setFittedTextField(form.getTextField(employerFieldName(n)), row.employerName, helvetica);
        setFittedTextField(
          form.getTextField(`Contact Information${n}`),
          row.employerAddress,
          helvetica,
        );
        const suffix = methodCheckboxSuffix(row.methodOfContact);
        if (suffix) form.getCheckBox(`Check Box${n}${suffix}`).check();
      });
    });

    removeFieldsByName(form, REMOVED_FIELDS);
    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const miAdapter: OfficialFormAdapter = {
  id: 'MI_UIA1583' as FormId,
  stateCode: 'MI',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('MI_UIA1583'),
  fill: fillMiUia1583,
};
