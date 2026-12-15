import { weekStartOf } from '@jobs/lib/format';
import { loadFormTemplate } from './templateAssets';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
  mergeFlattened,
  tableAt,
} from '../formAdapter';
import { type HorizontalAlign, type VisualBox, drawTextInBox, drawWrappedInBox } from '../overlay';
import type { FormId } from '../stateRegistry';
import {
  type WeekGroup,
  type WorkSearchRow,
  fmtFormDate,
  fmtShortDate,
} from '../workSearchEntries';

/**
 * Connecticut UI-230 "CTDOL Unemployment Insurance Work Search Record" (Rev.
 * 03/2025) — a FLAT/print-only overlay adapter: the template ships with zero
 * AcroForm fields, so every value below is drawn at a coordinate measured
 * against the rendered page rather than filled by field name.
 *
 * Template anatomy (verified by rendering the blank template at 2x —
 * 1224x1584px — and cross-checking every gridline in pixels; points = px /
 * 2). Single 612x792pt portrait page, no /Rotate:
 * - Header banner + bold instructions paragraph, then a week-ending line
 *   with TWO date blanks: "Work Search Activities for Week of Sunday (date)
 *   ____ to Saturday (date) ____". The Saturday blank takes the block's
 *   `weekEnding`; the Sunday blank takes `weekEnding - 6 days` (this form's
 *   week runs Sun-Sat, i.e. WeekEndingDay = 6 in stateRegistry terms).
 * - Table 1 "employer contacts": 3 data rows x 6 columns — Activity Date;
 *   Employer Name, Address/Website, Telephone Number (ONE merged wide
 *   cell); Contact Method; Name of Person Contacted/Job Order No.;
 *   Job/Position Applied For; Status. This is the only table our data model
 *   can honestly fill — every WorkSearchRow column has a home here.
 * - Table 2 "other activities" (workshops, job fairs, reemployment
 *   services, resume uploads): 2 rows x 5 columns aimed at non-employer
 *   activities this app never tracks. Its columns are "Service
 *   Provider/Contact person" and "Place of activity (location, virtual)" —
 *   neither is personContacted or employerAddress, and there is no
 *   status/result column at all here. Left BLANK on every copy rather than
 *   mis-filing employer-contact data into columns that don't describe it.
 * - NO claimant name field and NO SSN/claimant-ID field anywhere on this
 *   form — nothing to fill or suppress for identity (see IDENTITY POLICY
 *   below).
 * - No signature / date-signed line.
 * - Bottom "I do not have any work search activities to report because:"
 *   free-text box — left blank; this app only ever emits an overlay copy
 *   when there is at least a week block to print, and hand-writing that
 *   explanation is the claimant's own call.
 *
 * COPY STRATEGY: the template is a single page and that one page IS the log
 * page (instructions and both tables share it) — there is no
 * boilerplate-only page to drop, unlike multi-page AcroForm templates. Each
 * copy = one Sun-Sat week (`weeksPerCopy` = 1); `rowsPerWeek` = 3, table 1's
 * row count. A week with more than 3 employer contacts spills into
 * additional copies carrying the SAME week-ending label
 * (`layoutBlocks`'s contract) — i.e. "include additional pages" per the
 * form's own footer text. Per-copy documents are loaded fresh from the
 * template bytes, drawn on, then merged page-by-page via `mergeFlattened`
 * (safe here even though there is no AcroForm to flatten — it is just a
 * page-copying merge).
 *
 * IDENTITY POLICY: no claimant name field exists on this form, so
 * `claimant` is accepted (for interface parity with every other adapter)
 * but intentionally never drawn.
 *
 * `opts.flatten` is a no-op — there are no AcroForm fields to flatten. It is
 * accepted so callers can treat every adapter uniformly.
 *
 * Split into a pure layout planner (`planCtUi230Overlay`, unit-testable
 * without touching PDF bytes) and a thin pdf-lib painter (`fillCtUi230`)
 * that replays the plan through the shared `drawTextInBox` /
 * `drawWrappedInBox` primitives — mirrors genericLog.ts's
 * plan/paint split, required here because pdf-lib has no way to read back
 * drawn text for assertions.
 */

const WEEKS_PER_COPY = 1;
const ROWS_PER_WEEK = 3;

// Week-ending line: two underlined blanks. y sits just above the printed
// underline (measured underline stroke at ~224pt from the top).
const WEEK_SUNDAY_BOX: VisualBox = { x: 317, y: 210, width: 65.5, height: 14 };
const WEEK_SATURDAY_BOX: VisualBox = { x: 478.5, y: 210, width: 66, height: 14 };

interface RowBand {
  /** Top edge of the row, in visual points from the page top. */
  y: number;
  height: number;
}

/** Table 1 (employer contacts) row bands, top-to-bottom. */
const TABLE1_ROWS: RowBand[] = [
  { y: 288.75, height: 50.25 },
  { y: 339, height: 50.5 },
  { y: 389.5, height: 50.5 },
];

interface ColumnBand {
  x: number;
  width: number;
}

/** Table 1 column x-bounds, measured from the rendered gridlines. */
const TABLE1_COLS: Record<
  'date' | 'employer' | 'method' | 'person' | 'position' | 'status',
  ColumnBand
> = {
  date: { x: 34, width: 53 },
  employer: { x: 87, width: 157.5 },
  method: { x: 244.5, width: 85.5 },
  person: { x: 330, width: 76.5 },
  position: { x: 406.5, width: 81 },
  status: { x: 487.5, width: 73 },
};

/** Height/inset for the single-line fields; text sits near the row's top rule. */
const LINE_BOX_HEIGHT = 14;
const ROW_TOP_PAD = 4;
/** Inset/height for the multi-line employer cell, which spans nearly the full row. */
const EMPLOYER_TOP_PAD = 3;

/** One drawing instruction for a page of the output PDF. */
export interface CtOverlayItem {
  /** 1-based page number within THIS fill's output (one page per week copy). */
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  align?: HorizontalAlign;
  /** true => painted with drawWrappedInBox (only the merged employer cell). */
  wrap?: boolean;
}

export interface CtOverlayPlan {
  /** Number of template copies (= number of output pages) this plan spans. */
  pageCount: number;
  items: CtOverlayItem[];
}

/**
 * Compose the employer name + address/website into the single flowing cell
 * this form provides — there is no separate address column to place it in.
 * No phone number is ever composed in: WorkSearchRow carries none.
 */
function composeEmployerCell(row: WorkSearchRow): string {
  return [row.employerName.trim(), row.employerAddress.trim()].filter(Boolean).join(' — ');
}

function pushLine(
  items: CtOverlayItem[],
  page: number,
  col: ColumnBand,
  band: RowBand,
  text: string,
  align: HorizontalAlign = 'left',
): void {
  if (!text.trim()) return;
  items.push({
    page,
    x: col.x,
    y: band.y + ROW_TOP_PAD,
    width: col.width,
    height: LINE_BOX_HEIGHT,
    text,
    align,
  });
}

/**
 * Pure layout planner: turns week groups into page-tagged draw instructions
 * against the template's measured geometry. Contains no pdf-lib dependency,
 * so it is unit-testable without loading PDF bytes.
 */
export function planCtUi230Overlay(weeks: WeekGroup[]): CtOverlayPlan {
  const blocks = layoutBlocks(weeks, ROWS_PER_WEEK);
  // weeksPerCopy = 1, so every chunk holds at most one block; chunkIntoForms
  // still guarantees at least one (possibly empty) chunk.
  const chunks = chunkIntoForms(blocks, WEEKS_PER_COPY);
  const items: CtOverlayItem[] = [];

  chunks.forEach((chunk, chunkIndex) => {
    const page = chunkIndex + 1;
    const block = chunk[0];
    if (!block) return; // No data for this copy: blank template page.

    const saturday = block.weekEnding;
    const sunday = weekStartOf(saturday);
    items.push({ page, ...WEEK_SUNDAY_BOX, text: fmtFormDate(sunday), align: 'center' });
    items.push({ page, ...WEEK_SATURDAY_BOX, text: fmtFormDate(saturday), align: 'center' });

    block.rows.slice(0, ROWS_PER_WEEK).forEach((row, r) => {
      const band = tableAt(TABLE1_ROWS, r);
      pushLine(items, page, TABLE1_COLS.date, band, fmtShortDate(row.contactDate));

      const employerText = composeEmployerCell(row);
      if (employerText) {
        items.push({
          page,
          x: TABLE1_COLS.employer.x,
          y: band.y + EMPLOYER_TOP_PAD,
          width: TABLE1_COLS.employer.width,
          height: band.height - EMPLOYER_TOP_PAD * 2,
          text: employerText,
          wrap: true,
        });
      }

      pushLine(items, page, TABLE1_COLS.method, band, row.methodOfContact);
      pushLine(items, page, TABLE1_COLS.person, band, row.personContacted);
      pushLine(items, page, TABLE1_COLS.position, band, row.typeOfWork);
      pushLine(items, page, TABLE1_COLS.status, band, row.resultShort, 'center');
    });
  });

  return { pageCount: chunks.length, items };
}

export async function fillCtUi230(
  formBytes: Uint8Array,
  _claimant: Claimant,
  weeks: WeekGroup[],
  _opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const plan = planCtUi230Overlay(weeks);

  const copies = [];
  for (let i = 0; i < plan.pageCount; i++) {
    const doc = await PDFDocument.load(formBytes);
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.getPage(0);
    const pageNumber = i + 1;

    for (const item of plan.items) {
      if (item.page !== pageNumber) continue;
      const box: VisualBox = { x: item.x, y: item.y, width: item.width, height: item.height };
      if (item.wrap) {
        drawWrappedInBox(page, item.text, box, helvetica, {
          align: item.align,
          size: 8,
          maxLines: 4,
        });
      } else {
        drawTextInBox(page, item.text, box, helvetica, { align: item.align, size: 9 });
      }
    }
    copies.push(doc);
  }

  return mergeFlattened(copies);
}

export const ctUi230Adapter: OfficialFormAdapter = {
  id: 'CT_UI230' as FormId,
  stateCode: 'CT',
  kind: 'overlay',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('CT_UI230'),
  fill: fillCtUi230,
};
