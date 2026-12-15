import { loadFormTemplate } from './templateAssets';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
  tableAt,
} from '../formAdapter';
import { type HorizontalAlign, type VisualBox, drawTextInBox, drawWrappedInBox } from '../overlay';
import type { FormId } from '../stateRegistry';
import { type WeekGroup, fmtFormDate } from '../workSearchEntries';

/**
 * South Dakota DLR WIOA Section 10 "Form 66" — Employer Contacts / Job Search
 * Tracking Sheet (REV 07/2019). A WIOA workforce-services tracking sheet, NOT
 * a UI weekly-claim certification — but bundled here because states point
 * claimants at it as their work-search record.
 *
 * This is a PRINT-ONLY overlay form: the PDF has a real text layer but zero
 * AcroForm fields (confirmed against the file — no widgets, no XFA, no
 * checkboxes), so every value below is drawn at a measured coordinate rather
 * than set on a named field.
 *
 * Template anatomy (measured from the actual PDF text/vector layer AND
 * cross-checked by rendering the blank template at 2x and detecting the
 * table's gridlines pixel-for-pixel — both methods agree to within ~0.5pt):
 * - One landscape page, 792x612pt, /Rotate 0 (no rotation compensation
 *   needed; visual coordinates equal PDF user-space coordinates here).
 * - Header: a single "JOB SEEKER NAME:" blank — an underline rule running
 *   from x=149.8 to x=525.2 at y=157 (visual, i.e. ~157pt down from the
 *   top). No SSN, claimant-ID, week-ending, signature, or date-signed field
 *   exists anywhere on this form — there is nothing else to guard.
 * - Below the header, one 12-row contact table, columns left to right:
 *   CONTACT DATE (45pt), NAME OF BUSINESS (126pt), BUSINESS ADDRESS /
 *   TELEPHONE AND/OR EMAIL OR WEBSITE (234pt, wide enough to wrap two
 *   lines), CONTACT METHOD (63pt, free text — no checkboxes), NAME OF
 *   PERSON CONTACTED (126pt), JOB APPLIED FOR (139pt). There is NO
 *   result/outcome column on this form; result data is dropped rather than
 *   forced into a column that doesn't exist.
 * - Footer text ("DLR WIOA – Section 10 – Form 66", "REV 07/2019") and the
 *   "copy this page or go online... to print additional pages" note in the
 *   header box are static content, never touched.
 *
 * COPY STRATEGY: the whole page (header + table) is the "log page" — there
 * is no separate boilerplate/instructions page to drop, so every chunk gets
 * exactly one copyPages(template, [0]) plus its own drawn values.
 *
 * ROW / WEEK MODEL: unlike the week-block forms (ADJ034F, WS5, ...), this
 * form has NO per-week grouping printed anywhere — no "week ending" blank,
 * no rule separating one week's contacts from the next. It is a flat,
 * continuous 12-row log, and the form's own footer says extra contacts
 * "beyond 12" simply go on additional copies of the same page. To pack rows
 * continuously across week boundaries (instead of wasting a whole page on
 * every calendar week, however few contacts it holds), this adapter sets
 * ROWS_PER_WEEK = 1 (every layoutBlocks() block holds at most one contact —
 * or zero for an empty week) and WEEKS_PER_COPY = 12 (the page's row
 * capacity). A block's index within its chunk is therefore exactly the
 * physical row it prints on, regardless of which calendar week contributed
 * it. Empty weeks are dropped entirely (`layoutBlocks(..., { keepEmptyWeeks:
 * false })`): reserving a slot for one would print a blank row in the middle
 * of the log, and this form has no "week ending" box to annotate the gap with,
 * so the blank would read as a missing contact rather than a skipped week.
 *
 * IDENTITY POLICY: only the JOB SEEKER NAME blank is ever written (first +
 * middle initial + last, since there is a single combined name line rather
 * than separate first/last boxes). Nothing else on this form is an identity
 * field, so there is nothing further to withhold.
 *
 * opts.flatten is a no-op here: with zero AcroForm fields there is nothing to
 * flatten. It is still accepted (and ignored) to satisfy the shared
 * OfficialFormAdapter#fill signature.
 */

const ROWS_PER_WEEK = 1;
const ROWS_PER_PAGE = 12;
const WEEKS_PER_COPY = ROWS_PER_PAGE;

/** The claimant-name underline, in visual (top-left-origin) points. */
const NAME_BOX: VisualBox = { x: 152, y: 148, width: 372, height: 11 };

/**
 * Row top/bottom boundaries, in visual points, measured from the rendered
 * template (12 rows, ~28.1pt tall each) — cross-checked against a pixel scan
 * of the gridlines at 2x render scale.
 */
const ROW_Y = [
  202.58, 230.85, 258.85, 287.12, 315.12, 343.4, 371.4, 399.68, 427.68, 455.68, 483.95, 511.95,
  540.26,
];

/** Column x-boundaries, in visual points, left to right across the table. */
const COL_X = {
  contactDate: [24.98, 70.03],
  employerName: [70.03, 196.05],
  employerAddress: [196.05, 430.13],
  methodOfContact: [430.13, 493.15],
  personContacted: [493.15, 619.2],
  typeOfWork: [619.2, 758.61],
} as const;

type ColumnField = keyof typeof COL_X;

function columnBox(field: ColumnField, rowTop: number, rowBottom: number): VisualBox {
  const [x0, x1] = COL_X[field];
  return { x: x0, y: rowTop, width: x1 - x0, height: rowBottom - rowTop };
}

/** Best-effort single display line for the combined JOB SEEKER NAME blank. */
function formatFullName(claimant: Claimant): string {
  const middle = claimant.middleInitial.trim();
  return [claimant.firstName.trim(), middle ? `${middle}.` : '', claimant.lastName.trim()]
    .filter(Boolean)
    .join(' ');
}

/**
 * One planned text draw: a logical field, the box it belongs in (visual
 * coordinates), and whether the painter should wrap it across lines or
 * shrink/ellipsize it on one. Pure and PDF-free so it can be unit tested
 * exhaustively without loading the template bytes.
 */
export interface SDPlannedCell extends VisualBox {
  /** Index of the physical page this cell belongs on (one page per copy). */
  page: number;
  field: 'name' | ColumnField;
  text: string;
  align: HorizontalAlign;
  wrap: boolean;
  size: number;
  maxLines?: number;
}

/**
 * Pure layout planner: turns a claimant + week groups into the flat list of
 * text boxes the painter will draw, with no PDF dependency at all. Blank
 * values are omitted (drawing them would be a no-op anyway), keeping the plan
 * a direct readout of what will actually appear on the page.
 */
export function planSdForm66Overlay(claimant: Claimant, weeks: WeekGroup[]): SDPlannedCell[] {
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_WEEK, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
  const cells: SDPlannedCell[] = [];
  const fullName = formatFullName(claimant);

  chunks.forEach((chunk, page) => {
    if (fullName) {
      cells.push({
        page,
        field: 'name',
        ...NAME_BOX,
        text: fullName,
        align: 'left',
        wrap: false,
        size: 10,
      });
    }

    // Each block's index within its chunk IS the physical row it prints on —
    // see the ROW / WEEK MODEL note above. Empty weeks never reach here
    // (keepEmptyWeeks: false), so every block carries exactly one contact.
    chunk.forEach((block, row) => {
      const entry = block.rows[0];
      if (row >= ROWS_PER_PAGE || !entry) return;
      const top = tableAt(ROW_Y, row);
      const bottom = tableAt(ROW_Y, row + 1);

      const push = (
        field: ColumnField,
        text: string,
        opts: { wrap: boolean; size: number; maxLines?: number },
      ) => {
        if (!text.trim()) return;
        cells.push({
          page,
          field,
          ...columnBox(field, top, bottom),
          text,
          align: 'left',
          ...opts,
        });
      };

      push('contactDate', fmtFormDate(entry.contactDate), { wrap: false, size: 8 });
      push('employerName', entry.employerName, { wrap: true, size: 8, maxLines: 2 });
      push('employerAddress', entry.employerAddress, { wrap: true, size: 8, maxLines: 2 });
      push('methodOfContact', entry.methodOfContact, { wrap: false, size: 8 });
      push('personContacted', entry.personContacted, { wrap: false, size: 8 });
      push('typeOfWork', entry.typeOfWork, { wrap: true, size: 8, maxLines: 2 });
    });
  });

  return cells;
}

export async function fillSdForm66(
  formBytes: Uint8Array,
  claimant: Claimant,
  weeks: WeekGroup[],
  _opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const plan = planSdForm66Overlay(claimant, weeks);
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_WEEK, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );

  const template = await PDFDocument.load(formBytes);
  const output = await PDFDocument.create();
  const helvetica = await output.embedFont(StandardFonts.Helvetica);

  // Every chunk gets its own copy of the single log page — there is no
  // separate boilerplate/instructions page on this template to drop.
  for (let i = 0; i < chunks.length; i++) {
    const [page] = await output.copyPages(template, [0]);
    output.addPage(page);
  }

  const byPage = new Map<number, SDPlannedCell[]>();
  for (const cell of plan) {
    const list = byPage.get(cell.page);
    if (list) list.push(cell);
    else byPage.set(cell.page, [cell]);
  }

  output.getPages().forEach((page, i) => {
    for (const cell of byPage.get(i) ?? []) {
      const box: VisualBox = { x: cell.x, y: cell.y, width: cell.width, height: cell.height };
      if (cell.wrap) {
        drawWrappedInBox(page, cell.text, box, helvetica, {
          align: cell.align,
          size: cell.size,
          maxLines: cell.maxLines,
        });
      } else {
        drawTextInBox(page, cell.text, box, helvetica, { align: cell.align, size: cell.size });
      }
    }
  });

  return output.save();
}

export const sdAdapter: OfficialFormAdapter = {
  id: 'SD_FORM66' as FormId,
  stateCode: 'SD',
  kind: 'overlay',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('SD_FORM66'),
  fill: fillSdForm66,
};
