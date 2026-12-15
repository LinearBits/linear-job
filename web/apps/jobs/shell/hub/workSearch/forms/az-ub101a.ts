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
import { type WeekGroup, fmtFormDate } from '../workSearchEntries';

/**
 * Arizona DES UB-101-A "Work Search" record (Rev. 4-17) AcroForm adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary):
 * - Landscape letter, two pages, 195 text fields, no checkboxes. Page 1 is the
 *   English form: a flat 14-row contact table logging all searches "from the
 *   beginning date of your UI claim". Page 2 is the Spanish copy (UB-101-A-S,
 *   12 rows) of the same form; only the English page is filled — the Spanish
 *   page ships blank so a Spanish-speaking claimant can transcribe by hand.
 * - There are NO week blocks and no week-ending field anywhere, so the layout
 *   is modeled as weeksPerCopy = 1 and rowsPerWeek = 14: each copy holds up to
 *   fourteen contacts of a single week (weeks stay ordered and never
 *   interleave), and each row prints its own full contact date (MM/DD/YYYY)
 *   because nothing else on the page supplies the year.
 * - Header: `Claimant's_Name` takes the name in the printed "(Last, First,
 *   M.I.)" order. `Work_Search` is the UI-claim beginning date, which this app
 *   cannot know — it is left blank for the claimant. `Social_Number` is the
 *   SSN and is NEVER written.
 * - Row N (1-14) columns, left to right: `Date_RowN` (date of contact),
 *   `Type_ContactRowN` (method — row 14's real name is 'Type_ContactRow14  '
 *   with TWO trailing spaces), employer name-and-address combined cell
 *   (`Name_AddRowN` for rows 1-6 and 8-10 but `Name_AddrRowN` — extra 'r' —
 *   for rows 7 and 11-14), `Phone_NumberRowN` (employer phone; the app tracks
 *   no employer phone, so it stays blank), `Name_ContactedRowN` (person
 *   contacted), `Type_WorkRowN` (position sought), `Results_CommentsRowN`
 *   (~98pt wide, so the short result label is used).
 * - The signature row ("Claimant's_Signature ", "Date_Claimant's",
 *   "Deputy's_Signature ", "Date_Deputy's " — note trailing spaces) is left
 *   blank for wet signatures, and every Spanish-page field (Fila rows,
 *   `Nombre_Reclamante`, `Registro_Trabajo`, and the SSN `Número_Seguro`)
 *   is never touched.
 * - No field carries MaxLen; widget DAs are mostly auto-size Times with
 *   DoNotScroll set on many rows, so values are fitted (shrink, then ellipsis)
 *   and every appearance is regenerated with an embedded Helvetica.
 *
 * The bundled asset is a REPAIRED copy of the DES download: the original is
 * AES-encrypted with a broken xref that pdf-lib cannot open, so the shipped
 * template is the decrypted rebuild (195 fields, no stored values, no orphan
 * widgets) that pdf-lib loads and fills cleanly.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_COPY = 14;

/** Rows whose employer name/address cell spells "Addr" instead of "Add". */
const ADDR_SPELLED_ROWS = new Set([7, 11, 12, 13, 14]);

function nameAddressField(n: number): string {
  return ADDR_SPELLED_ROWS.has(n) ? `Name_AddrRow${n}` : `Name_AddRow${n}`;
}

function contactTypeField(n: number): string {
  // Row 14's field name really does end in two spaces in the AcroForm.
  return n === 14 ? 'Type_ContactRow14  ' : `Type_ContactRow${n}`;
}

export async function fillAZUb101a(
  formBytes: Uint8Array,
  claimant: Claimant,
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

  const fullName = [
    claimant.lastName.trim(),
    claimant.firstName.trim(),
    claimant.middleInitial.trim() ? `${claimant.middleInitial.trim()}.` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const copies = [];
  for (const chunk of chunks) {
    const doc = await PDFDocument.load(formBytes);
    const form = doc.getForm();
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);

    setFittedTextField(form.getTextField("Claimant's_Name"), fullName, helvetica);

    for (const block of chunk) {
      block.rows.forEach((row, r) => {
        const n = r + 1;
        setFittedTextField(
          form.getTextField(`Date_Row${n}`),
          fmtFormDate(row.contactDate),
          helvetica,
        );
        setFittedTextField(form.getTextField(contactTypeField(n)), row.methodOfContact, helvetica);
        setFittedTextField(
          form.getTextField(nameAddressField(n)),
          [row.employerName, row.employerAddress].filter(Boolean).join(', '),
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Name_ContactedRow${n}`),
          row.personContacted,
          helvetica,
        );
        setFittedTextField(form.getTextField(`Type_WorkRow${n}`), row.typeOfWork, helvetica);
        setFittedTextField(
          form.getTextField(`Results_CommentsRow${n}`),
          row.resultShort,
          helvetica,
        );
      });
    }

    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const azAdapter: OfficialFormAdapter = {
  id: 'AZ_UB101A' as FormId,
  stateCode: 'AZ',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_COPY,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('AZ_UB101A'),
  fill: fillAZUb101a,
};
