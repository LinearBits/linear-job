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
import { type WeekGroup, fmtFormDate, fmtShortDate } from '../workSearchEntries';

/**
 * Illinois ADJ034F "Work Search Record" (IDES, Rev. 09/2011) — the reference
 * AcroForm adapter.
 *
 * Template anatomy (verified against the PDF's field dictionary):
 * - Header: `lstname`, `frstname`, `mi` (MaxLen 1). `idssn` exists but is never
 *   written — the claimant adds their own ID/SSN after download.
 * - Six week blocks `weekend1..weekend6` of five rows each. Rows are numbered
 *   globally 1..30; block k (1-based) owns rows 5(k-1)+1 .. 5k, each row having
 *   `date{n}`, `name{n}`, `address{n}`, `personcontact{n}`, `methodcontact{n}`,
 *   `typework{n}`, `result{n}`.
 * - Interactive extras `print`, `Save`, `aa` are removed before flattening.
 * - Field appearances reference non-embedded ArialMT, so after filling we
 *   regenerate every appearance with an embedded Helvetica.
 *
 * The bundled asset is a REPAIRED copy of the IDES download: the original's
 * /Fields tree points at orphaned duplicate widgets, which breaks flattening
 * and makes filled values invisible in real viewers. It is also scrubbed of any
 * stored values. See ../research/repair-adj034f.py for the one-time rebuild.
 */

const WEEKS_PER_COPY = 6;
const ROWS_PER_WEEK = 5;
const REMOVED_FIELDS = new Set(['print', 'Save', 'aa']);

export async function fillAdj034f(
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

    setFittedTextField(form.getTextField('lstname'), claimant.lastName, helvetica);
    setFittedTextField(form.getTextField('frstname'), claimant.firstName, helvetica);
    setFittedTextField(form.getTextField('mi'), claimant.middleInitial, helvetica);

    chunk.forEach((block, b) => {
      setFittedTextField(
        form.getTextField(`weekend${b + 1}`),
        fmtFormDate(block.weekEnding),
        helvetica,
      );
      block.rows.forEach((row, r) => {
        const n = b * ROWS_PER_WEEK + r + 1;
        setFittedTextField(form.getTextField(`date${n}`), fmtShortDate(row.contactDate), helvetica);
        setFittedTextField(form.getTextField(`name${n}`), row.employerName, helvetica);
        setFittedTextField(form.getTextField(`address${n}`), row.employerAddress, helvetica);
        setFittedTextField(form.getTextField(`personcontact${n}`), row.personContacted, helvetica);
        setFittedTextField(form.getTextField(`methodcontact${n}`), row.methodOfContact, helvetica);
        setFittedTextField(form.getTextField(`typework${n}`), row.typeOfWork, helvetica);
        setFittedTextField(form.getTextField(`result${n}`), row.resultShort, helvetica);
      });
    });

    removeFieldsByName(form, REMOVED_FIELDS);
    form.updateFieldAppearances(helvetica);
    if (flatten) form.flatten();
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const ilAdj034fAdapter: OfficialFormAdapter = {
  id: 'IL_ADJ034F',
  stateCode: 'IL',
  kind: 'acroform',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('IL_ADJ034F'),
  fill: fillAdj034f,
};
