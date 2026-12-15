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
 * New Jersey Division of Unemployment Insurance "Work Search Record" adapter.
 *
 * Template anatomy (verified by rendering the bundled PDF at 2x and
 * cross-checking every boundary against the pixel grid): a single flat
 * PRINT-ONLY page (612x792pt, zero AcroForm fields) — an intro paragraph over
 * one contact-log table of 20 blank data rows. There is no claimant name,
 * SSN/ID, or week-ending field anywhere on the page, so nothing sensitive
 * exists to guard and nothing identity-related is ever drawn. Because the
 * form carries no week-ending box, every row prints its OWN full MM/DD/YYYY
 * date rather than the week-relative "M/D" short form.
 *
 * Since the table has no per-week structure at all (no week label, no block
 * repeated per week), it is modeled the same way the other flat "log" forms
 * are (see nm-work-search-log.ts, wv-work-search-log.ts): weeksPerCopy = 1
 * and rowsPerWeek = 20, so one physical copy of the template always holds
 * exactly one week's rows (up to the table's 20-row capacity) and a week with
 * more than 20 entries spills onto additional copies of the same page, per
 * the template's own instruction to "continue your list on separate sheets".
 *
 * Column mapping (7 columns, all overlay text — there are no field names):
 * - "Date of Contact" -> row.contactDate (full MM/DD/YYYY; the column is only
 *   ~46pt wide so drawTextInBox shrinks it as needed).
 * - "Employer name, address, phone number" -> employerName and
 *   employerAddress joined and wrapped together (the form has no separate
 *   phone number this app tracks, so nothing is drawn for it — blank is the
 *   honest "unknown").
 * - "Method of contact" -> row.methodOfContact.
 * - "Name of person contacted" -> row.personContacted (blank unless tracked).
 * - "Position applied for" -> row.typeOfWork, wrapped over up to two lines.
 * - "Was application taken?" -> a constant "Yes" for every printed row. This
 *   is not a fabricated value: partitionEligible/deriveRow only ever produce
 *   a WorkSearchRow for an application that reached a SUBMITTED status
 *   (applied/interviewing/offer/rejected/withdrawn), so every row this
 *   adapter is handed already represents a taken application by construction
 *   (the same reasoning wv-work-search-log.ts uses for its unconditional
 *   "Job Application/Referral" checkbox).
 * - "Result of contact" -> row.resultLong (the column is wide enough, ~79pt,
 *   to wrap the fuller phrasing over two lines rather than the terse
 *   resultShort used on narrower official-form Results columns).
 *
 * opts.flatten is a no-op here: the output PDF never had AcroForm fields to
 * flatten in the first place, so the parameter is accepted (for interface
 * conformance) and otherwise ignored.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_COPY = 20;

/** Row boundaries in visual points (origin top-left, y down) — top edge of each of the 20 rows plus the table's bottom edge. */
const ROW_Y = [
  152.7, 181.9, 211.3, 240.6, 269.9, 299.2, 328.5, 357.8, 387.1, 416.4, 445.6, 475.1, 504.3, 533.5,
  563.0, 592.2, 621.5, 650.9, 680.1, 709.4, 738.8,
];

/** Column boundaries in visual points, left-to-right across the 7 columns. */
const COL_X = [30.6, 76.5, 211.5, 266.6, 355.5, 432.0, 502.6, 581.4];

export interface NjOverlayRun {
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

function box(colIndex: number, rowIndex: number) {
  return {
    x: tableAt(COL_X, colIndex),
    y: tableAt(ROW_Y, rowIndex),
    width: tableAt(COL_X, colIndex + 1) - tableAt(COL_X, colIndex),
    height: tableAt(ROW_Y, rowIndex + 1) - tableAt(ROW_Y, rowIndex),
  };
}

/** Join employer name + address into one string for the shared employer/address/phone cell. */
function employerCell(employerName: string, employerAddress: string): string {
  return [employerName, employerAddress]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' — ');
}

/**
 * Pure layout planner: turns claimant weeks into overlay runs against the
 * template's measured geometry, with no pdf-lib dependency, so the mapping
 * from data to cell coordinates is exhaustively unit-testable.
 */
export function planNjOverlay(weeks: WeekGroup[]): NjOverlayRun[] {
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_COPY, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
  const runs: NjOverlayRun[] = [];

  chunks.forEach((chunk, page) => {
    const rows = chunk[0]?.rows ?? [];
    rows.slice(0, ROWS_PER_COPY).forEach((row, r) => {
      runs.push({
        page,
        ...box(0, r),
        text: fmtFormDate(row.contactDate),
        align: 'center',
        size: 8,
      });
      runs.push({
        page,
        ...box(1, r),
        text: employerCell(row.employerName, row.employerAddress),
        maxLines: 3,
        size: 8,
      });
      runs.push({ page, ...box(2, r), text: row.methodOfContact, size: 8 });
      runs.push({ page, ...box(3, r), text: row.personContacted, size: 8 });
      runs.push({ page, ...box(4, r), text: row.typeOfWork, maxLines: 2, size: 8 });
      // "Was application taken?" — see docblock: always Yes, never fabricated.
      runs.push({ page, ...box(5, r), text: 'Yes', align: 'center', size: 8 });
      runs.push({ page, ...box(6, r), text: row.resultLong, maxLines: 2, size: 7 });
    });
  });

  return runs;
}

async function paintNjOverlay(
  formBytes: Uint8Array,
  weeks: WeekGroup[],
  _opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_COPY, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
  const runs = planNjOverlay(weeks);

  const output = await PDFDocument.create();
  const helvetica = await output.embedFont(StandardFonts.Helvetica);

  for (let i = 0; i < chunks.length; i++) {
    const template = await PDFDocument.load(formBytes);
    // The template is a single log page with no separate instructions page to
    // drop — every copy carries the whole (only) page.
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

/** opts.flatten is accepted for interface conformance but is a no-op: there are no AcroForm fields to flatten. */
export async function fillNjWorkSearchRecord(
  formBytes: Uint8Array,
  _claimant: Claimant,
  weeks: WeekGroup[],
  opts: FillOptions,
): Promise<Uint8Array> {
  return paintNjOverlay(formBytes, weeks, opts);
}

export const njAdapter: OfficialFormAdapter = {
  id: 'NJ_WORK_SEARCH_RECORD' as FormId,
  stateCode: 'NJ',
  kind: 'overlay',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_COPY,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('NJ_WORK_SEARCH_RECORD'),
  fill: fillNjWorkSearchRecord,
};
