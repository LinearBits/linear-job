import { weekStartOf } from '@jobs/lib/format';
import { loadFormTemplate } from './templateAssets';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
} from '../formAdapter';
import { drawTextInBox, drawWrappedInBox, type HorizontalAlign } from '../overlay';
import type { FormId } from '../stateRegistry';
import { type WeekGroup, fmtFormDate, fmtShortDate } from '../workSearchEntries';

/**
 * Tennessee TDLWD "TUC Work Search Log" (Division of Employment Security;
 * hosted on southwest.tn.edu, referencing jobs4tn.gov) — overlay adapter.
 *
 * The template is a FLAT one-page Word-export PDF (612x792pt US Letter, zero
 * AcroForm fields, no /Rotate) — the instructions paragraph and the log table
 * live on the SAME physical page, so there is no separate boilerplate page to
 * drop: every copy necessarily repeats the whole page, per COPY STRATEGY below.
 *
 * Template anatomy (measured by rendering the bundled asset at 2x and reading
 * every rule/label position off the pixel grid, px/2 = visual pt; cross-checked
 * twice against independent row scans of columns 2 and 3 for rows 1-3):
 * - Header "Name: ____" blank — underline runs visual x66-269 at y~384.5.
 *   Filled with the claimant's full name ("First M. Last").
 * - "Last (4) SSN: ____" sits on the same line, x323.5-458 — NEVER FILLED.
 * - "Week Beginning Sunday (MM/DD/YY) ____ through Saturday (MM/DD/YY) ____"
 *   — two week-date blanks at y~408.5: Sunday x191.5-260.5, Saturday
 *   x391.5-461. TN's week runs Sunday-Saturday (stateRegistry weekEndingDay:
 *   6), so the Saturday blank gets the block's own weekEnding and the Sunday
 *   blank gets weekEnding minus 6 days. This is a per-COPY header, not
 *   per-row — matches the form having only 3 contact rows per week/page.
 *   (NOTE: the pre-supplied survey placed these two lines at y~408/y~385 —
 *   the reverse of what the render shows. That reads as the survey having
 *   used PDF bottom-left y for those two values (792-408=384, 792-385=407,
 *   which matches this adapter's measured top-left visual y for the OTHER
 *   line each time) while stating the table's own geometry in the same
 *   bottom-left convention it labelled explicitly. The pixel measurement
 *   here is trusted over the arithmetic inversion.)
 * - One 6-column, 3-row contact table, columns left to right: DATE OF CONTACT
 *   (60pt) | BUSINESS NAME, ADDRESS AND PERSON'S EMAIL OR WEB ADDRESS (125pt)
 *   | PERSON'S NAME, TITLE AND PHONE NUMBER (114pt) | METHOD OF CONTACT
 *   (63pt, free text, no checkboxes) | JOB APPLIED FOR (85pt) | RESULTS OR
 *   FOLLOW UP ACTION ** (95pt). Table spans visual y421.5-740.25; row 1 is
 *   taller (~99.5pt) than rows 2-3 (~91pt each) in the source Word export.
 * - Columns 2 and 3 carry printed sub-labels INSIDE the cell rather than
 *   being one free blank:
 *   - Column 2: "N. Business Name and Address" (top) then a blank zone, then
 *     "Email or Web Address" (lower) then a second blank zone. employerName
 *     + employerAddress are joined and wrapped into the TOP zone only —
 *     WorkSearchRow has no field distinct from employerAddress that is
 *     reliably just a bare email/URL (employerAddress may itself already
 *     fold a derived application host into a single "city - host" string;
 *     see workSearchEntries.deriveRow), so re-splitting it to chase the
 *     "Email or Web Address" sub-blank would risk misplacing data rather
 *     than improving it. That lower zone is left blank on purpose.
 *   - Column 3: "Name" / "Title" / "Phone Number" stacked sub-labels for the
 *     person contacted. Only row.personContacted is ever known, so it is
 *     placed in the zone below "Name" (above "Title"); the Title and Phone
 *     Number zones are never touched — this app tracks neither, and leaving
 *     them blank is the honest "unknown" rather than a guess. (This is also
 *     not the claimant's own phone number, so it is unrelated to the
 *     identity-policy phone exclusion below — it is simply data this app
 *     does not have.)
 * - Columns 1, 4, 5, 6 have no sub-labels; values are drawn near the top of
 *   the cell. JOB APPLIED FOR and RESULTS are wide/tall enough (85pt/95pt on
 *   a ~91-99pt row) to wrap row.typeOfWork and row.resultLong over up to two
 *   lines rather than using the terser resultShort (compare nj/mn's wider
 *   Results columns, which make the same choice; ny-ws5.ts's much narrower
 *   111pt column instead keeps resultShort).
 * - Per-row DATE OF CONTACT uses fmtShortDate ("M/D") rather than a full
 *   year, mirroring il-adj034f.ts's date{n} fields — the year is already on
 *   the week-beginning/week-ending header line for this page.
 *
 * IDENTITY POLICY: only the claimant NAME blank is ever written. The "Last
 * (4) SSN" blank is never touched. There is no separate signature or
 * date-signed area on this form to guard.
 *
 * COPY STRATEGY: TN requires 3 work searches per week and the form itself
 * says "Copy this form as needed", i.e. one physical page per week. This is
 * modeled as weeksPerCopy = 1 / rowsPerWeek = 3: each FormBlock from
 * layoutBlocks becomes exactly one page/copy (so two separate 1-row weeks
 * still produce two page copies, each with its own week-beginning/ending
 * header — there is nowhere else on the page to show a second week), and a
 * week with more than 3 entries spills into additional copies of the same
 * page, each repeating the same week-beginning/ending dates (per
 * layoutBlocks' contract).
 *
 * `opts.flatten` is a no-op: there is no AcroForm to flatten, so it is
 * accepted (for interface parity with acroform adapters) and ignored.
 *
 * Split into a pure layout planner (`planTnTucLogOverlay`, unit-testable
 * without touching PDF bytes) and a thin pdf-lib painter (`fillTnTucLog`)
 * that replays the plan with an embedded Helvetica, mirroring genericLog.ts
 * and the other overlay adapters in this directory (e.g. sd-form66.ts).
 */

const ROWS_PER_WEEK = 3;
const WEEKS_PER_COPY = 1;

/** Claimant name underline, visual points (top-left origin). */
const NAME_BOX = { x: 66, y: 375, width: 200, height: 12 };
/** "Week Beginning Sunday (MM/DD/YY)" underline. */
const WEEK_START_BOX = { x: 192, y: 399, width: 68, height: 12 };
/** "through Saturday (MM/DD/YY)" underline. */
const WEEK_END_BOX = { x: 392, y: 399, width: 68, height: 12 };

/** Column x-bands, visual points, left to right across the 6-column table. */
const COL = {
  date: { x: 30, width: 60 },
  business: { x: 90, width: 125 },
  person: { x: 215, width: 114 },
  method: { x: 329, width: 63 },
  job: { x: 392, width: 85 },
  results: { x: 477, width: 95 },
} as const;

interface RowBand {
  top: number;
  bottom: number;
  /** Blank zone below "N. Business Name and Address", above "Email or Web Address". */
  businessZone: { y: number; height: number };
  /** Blank zone below "Name", above "Title" — the only Person sub-zone this app has data for. */
  personZone: { y: number; height: number };
}

/**
 * Per-row geometry, measured individually rather than via a fixed row-height
 * formula: row 1 is genuinely taller than rows 2-3 in the source document
 * (extra blank space before its "Email or Web Address" label), confirmed by
 * an independent pixel scan of each row.
 */
const ROWS: RowBand[] = [
  {
    top: 459,
    bottom: 558,
    businessZone: { y: 468, height: 59 },
    personZone: { y: 468, height: 27 },
  },
  {
    top: 558,
    bottom: 649,
    businessZone: { y: 567, height: 49 },
    personZone: { y: 567, height: 28 },
  },
  {
    top: 649,
    bottom: 740,
    businessZone: { y: 659, height: 48 },
    personZone: { y: 659, height: 26 },
  },
];

function claimantFullName(claimant: Claimant): string {
  const middle = claimant.middleInitial.trim();
  return [claimant.firstName.trim(), middle ? `${middle}.` : '', claimant.lastName.trim()]
    .filter(Boolean)
    .join(' ');
}

export interface TnOverlayRun {
  /** 0-based index of the output PDF page (== the template copy) this run belongs to. */
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  align?: HorizontalAlign;
  /** Draw with drawWrappedInBox (up to `maxLines`) instead of a single shrink-to-fit line. */
  wrap?: boolean;
  maxLines?: number;
  size?: number;
}

/**
 * Pure layout planner: claimant + week groups in, an ordered list of text runs
 * out — no PDF dependency at all, so the mapping from data to measured
 * coordinates is exhaustively unit-testable. Blank values are omitted
 * (drawing them would be a no-op anyway), keeping the plan a direct readout
 * of what will actually appear on the page.
 */
export function planTnTucLogOverlay(claimant: Claimant, weeks: WeekGroup[]): TnOverlayRun[] {
  const chunks = chunkIntoForms(layoutBlocks(weeks, ROWS_PER_WEEK), WEEKS_PER_COPY);
  const fullName = claimantFullName(claimant);
  const runs: TnOverlayRun[] = [];

  chunks.forEach((chunk, page) => {
    if (fullName) {
      runs.push({ page, ...NAME_BOX, text: fullName });
    }

    // weeksPerCopy = 1, so a chunk holds at most one FormBlock.
    const block = chunk[0];
    if (!block) return;

    runs.push({
      page,
      ...WEEK_START_BOX,
      text: fmtFormDate(weekStartOf(block.weekEnding)),
      align: 'center',
    });
    runs.push({ page, ...WEEK_END_BOX, text: fmtFormDate(block.weekEnding), align: 'center' });

    block.rows.slice(0, ROWS_PER_WEEK).forEach((row, r) => {
      const band = ROWS[r];
      if (!band) return;

      const push = (
        colBox: { x: number; width: number },
        y: number,
        height: number,
        text: string,
        opts: { align?: HorizontalAlign; wrap?: boolean; maxLines?: number; size?: number } = {},
      ) => {
        if (!text.trim()) return;
        runs.push({ page, x: colBox.x, y, width: colBox.width, height, text, size: 8, ...opts });
      };

      push(COL.date, band.top + 4, 16, fmtShortDate(row.contactDate), { align: 'center' });

      const businessText = [row.employerName, row.employerAddress]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', ');
      push(COL.business, band.businessZone.y, band.businessZone.height, businessText, {
        wrap: true,
        maxLines: 3,
      });

      push(COL.person, band.personZone.y, band.personZone.height, row.personContacted);

      push(COL.method, band.top + 4, 16, row.methodOfContact);

      push(COL.job, band.top + 4, band.bottom - band.top - 8, row.typeOfWork, {
        wrap: true,
        maxLines: 2,
      });

      push(COL.results, band.top + 4, band.bottom - band.top - 8, row.resultLong, {
        wrap: true,
        maxLines: 2,
      });
    });
  });

  return runs;
}

export async function fillTnTucLog(
  formBytes: Uint8Array,
  claimant: Claimant,
  weeks: WeekGroup[],
  _opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const template = await PDFDocument.load(formBytes);
  const runs = planTnTucLogOverlay(claimant, weeks);
  const chunks = chunkIntoForms(layoutBlocks(weeks, ROWS_PER_WEEK), WEEKS_PER_COPY);

  const output = await PDFDocument.create();
  const helvetica = await output.embedFont(StandardFonts.Helvetica);

  // The template is a single log page with no separate instructions page to
  // drop — every copy carries the whole (only) page.
  for (let i = 0; i < chunks.length; i++) {
    const [copiedPage] = await output.copyPages(template, [0]);
    output.addPage(copiedPage);
  }

  const byPage = new Map<number, TnOverlayRun[]>();
  for (const run of runs) {
    const list = byPage.get(run.page);
    if (list) list.push(run);
    else byPage.set(run.page, [run]);
  }

  output.getPages().forEach((page, i) => {
    for (const run of byPage.get(i) ?? []) {
      const box = { x: run.x, y: run.y, width: run.width, height: run.height };
      if (run.wrap) {
        drawWrappedInBox(page, run.text, box, helvetica, {
          align: run.align,
          size: run.size,
          maxLines: run.maxLines,
        });
      } else {
        drawTextInBox(page, run.text, box, helvetica, { align: run.align, size: run.size });
      }
    }
  });

  return output.save();
}

export const tnAdapter: OfficialFormAdapter = {
  id: 'TN_TUC_LOG' as FormId,
  stateCode: 'TN',
  kind: 'overlay',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_WEEK,
  printsWeekEnding: true,
  loadBytes: () => loadFormTemplate('TN_TUC_LOG'),
  fill: fillTnTucLog,
};
