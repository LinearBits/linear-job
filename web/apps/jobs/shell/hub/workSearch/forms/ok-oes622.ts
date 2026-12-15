import { loadFormTemplate } from './templateAssets';
import type { PDFFont, PDFTextField } from 'pdf-lib';
import type { FormId } from '../stateRegistry';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  fitText,
  layoutBlocks,
  measurerFor,
  mergeFlattened,
  setFittedTextField,
} from '../formAdapter';
import { type WeekGroup, fmtFormDate } from '../workSearchEntries';

/**
 * Oklahoma OES-622 "Work Search Form" (OESC, Rev. 04-2025) — AcroForm adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary):
 * - Single landscape page (792x612), 53 text fields, no checkboxes.
 * - Header: `Name` (full claimant name — one combined box), `CID number`
 *   (the Unemployment Claim ID; a claimant identifier, never written), and
 *   `DUA  TAA  number` (double spaces in the real field name; optional
 *   DUA/TAA #, never written). There is no SSN field on this form.
 * - Ten identical rows, top (Row1) to bottom (Row10), 1-based, no padding:
 *   `DateRowN`, `Employer Information Address contact name phone RowN`
 *   (single combined multiline cell), `Type of Work Applied forRowN`
 *   (no space between 'for' and 'RowN'), `Method of ApplicationRowN`,
 *   `ResultsRowN`. All but DateRowN are multiline.
 *
 * Week model: the form is a FLAT row list — no week-ending boxes at all — so
 * it is modeled as weeksPerCopy 1 / rowsPerWeek 10: each printed copy carries
 * one benefit week's contacts (a >10-entry week spills onto further copies),
 * weeks never mix on a page, and every row prints its own full contact date in
 * the "Date of Work Search" column. That is exactly what the printed page
 * claims, so the record reads honestly without a week label.
 *
 * Column mapping: the combined employer cell joins employer name, address,
 * and person-contacted (when tracked) with newlines, per the column header
 * "Employer Information (Address, contact name, phone #)" — no phone is ever
 * tracked, so none is printed. Results is ~195pt wide, so it takes the long
 * result phrasing.
 *
 * The template's AcroForm default DA is auto-size Helvetica and NeedAppearances
 * is not set, so after filling every appearance is regenerated with an embedded
 * Helvetica at the explicit fitted size — otherwise text would shrink
 * unpredictably or not render at all in some viewers.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_COPY = 10;

const employerFieldName = (n: number) => `Employer Information Address contact name phone Row${n}`;

/**
 * Fill one of the multiline table cells: fit each line to the cell width
 * (shrink, then ellipsize) at a size capped so all lines clear the cell height,
 * and pin one explicit size for the whole cell so the appearance is uniform.
 */
function setMultilineTextField(field: PDFTextField, lines: string[], font: PDFFont): void {
  const kept = lines.map((line) => line.trim()).filter(Boolean);
  if (kept.length === 0) return;
  const rect = field.acroField.getWidgets()[0]?.getRectangle();
  const width = Math.max((rect?.width ?? 100) - 4, 10);
  const height = Math.max((rect?.height ?? 12) - 4, 6);
  const byHeight = Math.floor((height / kept.length / 1.2) * 2) / 2;
  const maxSize = Math.min(9, Math.max(6, byHeight));
  const measure = measurerFor(font);
  const fitted = kept.map((line) => fitText(line, width, measure, { maxSize }));
  const size = Math.min(...fitted.map((f) => f.fontSize));
  field.setText(fitted.map((f) => f.text).join('\n'));
  field.acroField.setDefaultAppearance(`/Helv ${size} Tf 0 g`);
}

export async function fillOKOes622(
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
    // `CID number` and `DUA  TAA  number` are claimant identifiers: never written.

    chunk.forEach((block) => {
      block.rows.forEach((row, r) => {
        const n = r + 1;
        setFittedTextField(
          form.getTextField(`DateRow${n}`),
          fmtFormDate(row.contactDate),
          helvetica,
        );
        setMultilineTextField(
          form.getTextField(employerFieldName(n)),
          [row.employerName, row.employerAddress, row.personContacted],
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Type of Work Applied forRow${n}`),
          row.typeOfWork,
          helvetica,
        );
        setFittedTextField(
          form.getTextField(`Method of ApplicationRow${n}`),
          row.methodOfContact,
          helvetica,
        );
        setFittedTextField(form.getTextField(`ResultsRow${n}`), row.resultLong, helvetica);
      });
    });

    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const okAdapter: OfficialFormAdapter = {
  id: 'OK_OES622' as FormId,
  stateCode: 'OK',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_COPY,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('OK_OES622'),
  fill: fillOKOes622,
};
