import { loadFormTemplate } from './templateAssets';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
  tableAt,
} from '../formAdapter';
import type { FormId } from '../stateRegistry';
import { type WeekGroup, fmtFormDate } from '../workSearchEntries';
import { drawTextInBox, drawWrappedInBox, type HorizontalAlign } from '../overlay';

/**
 * Alaska Division of Employment and Training Services "Work Search Log"
 * adapter.
 *
 * Template anatomy (verified by rendering the bundled PDF at 2x and
 * cross-checking every boundary against the pixel grid): a single flat
 * PRINT-ONLY page — zero AcroForm fields. The MediaBox is 612x792 (portrait
 * letter) with /Rotate 90, so it displays LANDSCAPE at 792x612; every
 * coordinate below is a VISUAL point (origin top-left of the DISPLAYED page,
 * x right, y down) fed straight to the shared `overlay.ts` primitive, which
 * already compensates for the page's /Rotate — this adapter never touches raw
 * PDF space or rotation math itself.
 *
 * The top half of the page is instruction text ("WORK SEARCH LOG" plus UI
 * work-search rules); the bottom half is a single contact table of 6 blank
 * rows. Both live on the SAME (only) page, so unlike forms that ship a
 * separate boilerplate page, there is nothing to drop — every physical copy
 * necessarily reprints the instructions along with the table, because
 * they're the same page.
 *
 * There is no claimant-name field, no SSN/claimant-ID field, no signature
 * field, and no week-ending field anywhere on this form. Per the identity
 * policy nothing is drawn for a field that doesn't exist, and since there is
 * no week-ending box, every row prints its OWN full MM/DD/YYYY date (there is
 * no week-relative short form to fall back on). The table has no per-week
 * structure at all, so — matching how nj-work-search-record.ts and
 * wv-work-search-log.ts model their own flat logs — this is weeksPerCopy = 1,
 * rowsPerWeek = 6: one physical copy of the template always holds up to 6
 * contacts, and a week with more entries spills onto additional copies of the
 * same page.
 *
 * Column mapping (3 pre-printed columns):
 * - "Date of contact (mm/dd/yyyy)" -> row.contactDate, full MM/DD/YYYY,
 *   centered in a ~90pt-wide cell.
 * - "Employer/business name" -> row.employerName, wrapped over up to 2 lines
 *   in the ~337pt-wide cell (plenty of vertical room in the 45pt-tall row).
 * - "Method of contact" is a COMPOSITE cell with three pre-printed labeled
 *   sub-blanks per row: line 1 "Email ____ Website____", line 2
 *   "Address ____", line 3 "City ____ State___ Phone/fax ____". This app's
 *   WorkSearchRow only tracks a single combined `employerAddress` string
 *   ("city/location - website host", or just one half when the other is
 *   unknown) and a coarse `methodOfContact` category ("Email"/"Online") —
 *   never a literal email address, a standalone URL, a phone number, or a
 *   split city/state. So exactly one sub-blank is used: `employerAddress`
 *   goes on the "Address" line (the widest, least semantically specific
 *   blank), and the Email, Website, City, State, and Phone/fax sub-blanks are
 *   left blank for the claimant to fill in by hand. Printing the category
 *   word "Email"/"Online" onto the "Email ____"/"Website____" blanks would
 *   look like a mistaken or fabricated entry (those blanks ask for an actual
 *   address, not a category label), so — same "blank is the honest unknown"
 *   reasoning wv-work-search-log.ts uses for its untracked employer
 *   Phone/Email/URL fields — nothing is drawn there.
 * - There is no person-contacted column, no position/type-of-work column, and
 *   no result column anywhere on this form (verified against the render), so
 *   row.personContacted, row.typeOfWork, row.resultShort, and row.resultLong
 *   are never drawn.
 *
 * opts.flatten is a no-op here (for interface conformance only): the output
 * PDF never had AcroForm fields to flatten in the first place.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_COPY = 6;

/** Top edge of each of the 6 rows plus the table's bottom edge, in visual points. */
const ROW_Y = [327.5, 372.5, 417.5, 462.5, 507.5, 552.5, 597.5];

const DATE_COL = { x: 26.75, width: 90 };
const EMPLOYER_COL = { x: 116.75, width: 337.25 };
/** The "Address ____" sub-blank inside the composite Method-of-contact cell — the only sub-blank this adapter writes. */
const ADDRESS_LINE = { x: 494, width: 259.5 };
/** Offset from a row's top edge to the Address sub-blank's underline (same for every row — the 3 sub-lines repeat at a fixed pitch). */
const ADDRESS_LINE_OFFSET = 26.75;
const ADDRESS_LINE_HEIGHT = 10;

function rowHeight(r: number): number {
  return tableAt(ROW_Y, r + 1) - tableAt(ROW_Y, r);
}

export interface AkOverlayRun {
  /** 0-based index of the output PDF page (== the template copy) this run belongs to. */
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  align?: HorizontalAlign;
  /** When set, the run wraps across up to this many lines instead of one. */
  maxLines?: number;
  size?: number;
}

/**
 * Pure layout planner: turns claimant weeks into overlay runs against the
 * template's measured geometry, with no pdf-lib dependency, so the mapping
 * from data to cell coordinates is exhaustively unit-testable.
 */
export function planAkOverlay(weeks: WeekGroup[]): AkOverlayRun[] {
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_COPY, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
  const runs: AkOverlayRun[] = [];

  chunks.forEach((chunk, page) => {
    const rows = chunk[0]?.rows ?? [];
    rows.slice(0, ROWS_PER_COPY).forEach((row, r) => {
      runs.push({
        page,
        x: DATE_COL.x,
        y: tableAt(ROW_Y, r),
        width: DATE_COL.width,
        height: rowHeight(r),
        text: fmtFormDate(row.contactDate),
        align: 'center',
        size: 8,
      });
      runs.push({
        page,
        x: EMPLOYER_COL.x,
        y: tableAt(ROW_Y, r),
        width: EMPLOYER_COL.width,
        height: rowHeight(r),
        text: row.employerName,
        maxLines: 2,
        size: 9,
      });
      // Only the "Address" sub-blank is written — see the docblock for why
      // Email/Website/City/State/Phone-fax stay blank.
      runs.push({
        page,
        x: ADDRESS_LINE.x,
        y: tableAt(ROW_Y, r) + ADDRESS_LINE_OFFSET - ADDRESS_LINE_HEIGHT,
        width: ADDRESS_LINE.width,
        height: ADDRESS_LINE_HEIGHT,
        text: row.employerAddress,
        size: 8,
      });
    });
  });

  return runs;
}

async function paintAkOverlay(formBytes: Uint8Array, weeks: WeekGroup[]): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_COPY, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
  const runs = planAkOverlay(weeks);

  const output = await PDFDocument.create();
  const helvetica = await output.embedFont(StandardFonts.Helvetica);

  for (let i = 0; i < chunks.length; i++) {
    const template = await PDFDocument.load(formBytes);
    // The template is a single page carrying both the instructions and the
    // log table — there is no separate boilerplate page to drop, so every
    // copy necessarily carries the whole (only) page.
    const [copiedPage] = await output.copyPages(template, [0]);
    output.addPage(copiedPage);
    const page = output.getPage(i);

    for (const run of runs.filter((r) => r.page === i)) {
      const runBox = { x: run.x, y: run.y, width: run.width, height: run.height };
      if (run.maxLines && run.maxLines > 1) {
        drawWrappedInBox(page, run.text, runBox, helvetica, {
          maxLines: run.maxLines,
          size: run.size,
          align: run.align,
        });
      } else {
        drawTextInBox(page, run.text, runBox, helvetica, { size: run.size, align: run.align });
      }
    }
  }

  return output.save();
}

/**
 * opts.flatten and claimant are accepted for interface conformance but are
 * no-ops: there are no AcroForm fields to flatten, and this form has no
 * claimant-name (or any identity) field to write.
 */
export async function fillAkWorkSearchLog(
  formBytes: Uint8Array,
  _claimant: Claimant,
  weeks: WeekGroup[],
  _opts: FillOptions,
): Promise<Uint8Array> {
  return paintAkOverlay(formBytes, weeks);
}

export const akAdapter: OfficialFormAdapter = {
  id: 'AK_WORK_SEARCH_LOG' as FormId,
  stateCode: 'AK',
  kind: 'overlay',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_COPY,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('AK_WORK_SEARCH_LOG'),
  fill: fillAkWorkSearchLog,
};
