import { loadFormTemplate } from './templateAssets';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
  tableAt,
} from '../formAdapter';
import { drawTextInBox, drawWrappedInBox } from '../overlay';
import type { FormId } from '../stateRegistry';
import { type IsoDate, type WeekGroup, isoDateFields } from '../workSearchEntries';

/**
 * Nevada NUCS 4482 "Work Search Record" (DETR/ESD) — overlay adapter.
 *
 * The template is a FLAT one-page PDF (612x792pt US Letter, zero AcroForm
 * fields, PDF 1.4) — the whole document IS the log page, so every copy of a
 * fill is a fresh `copyPages([0])` of that single page with text drawn at
 * measured coordinates. There is nothing to drop: unlike forms bundling
 * separate instruction pages, NUCS 4482 has no boilerplate page to skip.
 *
 * Template anatomy (verified against a rendered page image, coordinates below
 * are VISUAL — top-left origin — after converting from the measured PDF
 * user-space survey; page has no /Rotate so the conversion is just
 * `visualY = 792 - pdfY`):
 * - Header "Name" blank: label at PDF x73-102/y602-610, underline drawn at
 *   PDF y600 from x102 to x319. Filled with the claimant's full name
 *   ("First M. Last"); NAME_BOX below targets a baseline just above that rule.
 * - Header "Date" blank (PDF x73-95/y621-629, underline x96-191) is the
 *   claimant's own record/preparation date, not a week-ending field and not
 *   supplied anywhere in the fill() inputs — left BLANK rather than
 *   fabricating "today". The claimant fills it in by hand.
 * - Header "Claimant ID" blank (PDF x378-563) is SSN-derived: NEVER FILLED,
 *   per the shared identity policy.
 * - One contact table, 10 rows per page, each 27pt tall. Column x-bands (PDF,
 *   same in visual space since no rotation): Date 26.8-71.8 (45pt) | Employer
 *   name/contact/title 71.8-269.8 (198pt) | Address & phone/website
 *   269.8-413.8 (144pt) | Type of work 413.8-494.8 (81pt) | Method/Results
 *   494.8-584.8 (90pt). Row 1 top sits at visual y389.4; each subsequent row
 *   is +27pt down (see `rowTop`).
 * - Method/Results is a single combined column; the form prints a legend
 *   above the table (T=Telephone, P=Person, R=Resume, I=Internet). Every
 *   contact this app tracks originates from an online job posting
 *   (Application method is always 'Online' or 'Email' — see
 *   workSearchEntries.deriveMethod), so `methodLegendCode` maps both to 'I'
 *   (Internet) — the only truthful code available; phone/in-person/mailed
 *   codes are kept for forward compatibility if that ever changes.
 * - Bottom-left "For Official Use Only" box (examiner verification + Dept Rep
 *   signature) is NEVER FILLED.
 *
 * IDENTITY POLICY: only the claimant NAME blank is written. SSN/claimant-ID,
 * the "For Official Use Only" box, and any signature/date-signed area are
 * never touched.
 *
 * COPY STRATEGY: nothing on this form is per-week (no week-ending blank), so
 * it is modeled as weeksPerCopy = 1 / rowsPerWeek = 10 — each `FormBlock` from
 * `layoutBlocks` becomes exactly one page/copy, holding up to 10 rows in
 * strict chronological order (weeks stay ordered and never interleave; a week
 * with more than 10 entries spills into a following block/page, same as every
 * other flat-table adapter in this directory, e.g. nm-work-search-log.ts).
 * Each row prints its own full contact date (abbreviated to MM/DD/YY — the
 * Date column measures only 45pt wide) since no week label supplies the year.
 *
 * `opts.flatten` is a no-op: there is no AcroForm to flatten, so it is
 * accepted (for interface parity with acroform adapters) and ignored.
 *
 * Split into a pure layout planner (`planNvOverlay`, unit-testable without
 * touching PDF bytes) and a thin pdf-lib painter (`fillNvNucs4482`) that
 * replays the plan with an embedded Helvetica, mirroring genericLog.ts.
 */

const ROWS_PER_PAGE = 10;
const WEEKS_PER_COPY = 1;
const ROW_HEIGHT = 27;
/** Visual y (top edge) of row 1 — converted from the measured PDF band y375.6-402.6. */
const FIRST_ROW_TOP = 389.4;

function rowTop(rowIndex: number): number {
  return FIRST_ROW_TOP + rowIndex * ROW_HEIGHT;
}

const COL = {
  date: { x: 26.8, width: 45 },
  employer: { x: 71.8, width: 198 },
  address: { x: 269.8, width: 144 },
  typeOfWork: { x: 413.8, width: 81 },
  methodResult: { x: 494.8, width: 90 },
} as const;

/** Baseline sits just above the underline measured at PDF y600 (visual y182-192). */
const NAME_BOX = { x: 102, y: 182, width: 217, height: 10 };

/** 'MM/DD/YY' — the Date column is only 45pt wide (measured), too narrow for a 4-digit year. */
function fmtShortYearDate(date: IsoDate): string {
  const [y, m, d] = isoDateFields(date);
  return `${m}/${d}/${y.slice(2)}`;
}

/**
 * Legend letter printed above the table (T=Telephone, P=Person, R=Resume,
 * I=Internet). This app only ever records 'Online' or 'Email' contacts (see
 * workSearchEntries.deriveMethod), both of which are honestly "Internet" —
 * the other codes are matched defensively in case that data model changes.
 */
function methodLegendCode(methodOfContact: string): 'T' | 'P' | 'R' | 'I' {
  const m = methodOfContact.trim().toLowerCase();
  if (m.includes('phone') || m.includes('call')) return 'T';
  if (m.includes('person') || m.includes('walk')) return 'P';
  // "resume" (not a bare "mail" substring match, which would misfire on "email").
  if (m.includes('resume')) return 'R';
  return 'I';
}

function claimantFullName(claimant: Claimant): string {
  const middle = claimant.middleInitial.trim() ? `${claimant.middleInitial.trim()}.` : '';
  return [claimant.firstName.trim(), middle, claimant.lastName.trim()].filter(Boolean).join(' ');
}

export type NvAlign = 'left' | 'center' | 'right';

/** One planned text draw. `page` is a 0-indexed copy number within this fill() call. */
export interface NvOverlayRun {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  align?: NvAlign;
  /** Draw with drawWrappedInBox (up to `maxLines`) instead of a single shrink-to-fit line. */
  wrap?: boolean;
  maxLines?: number;
}

/**
 * Pure layout planner: claimant + week groups in, an ordered list of text runs
 * out — no PDF bytes touched, so this is exhaustively unit-testable. Mirrors
 * genericLog.ts's planGenericLogLayout/buildGenericWorkSearchLog split.
 */
export function planNvOverlay(claimant: Claimant, weeks: WeekGroup[]): NvOverlayRun[] {
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_PAGE, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
  const fullName = claimantFullName(claimant);
  const runs: NvOverlayRun[] = [];

  chunks.forEach((chunk, page) => {
    runs.push({ page, ...NAME_BOX, text: fullName });

    const rows = chunk.flatMap((block) => block.rows);
    rows.forEach((row, i) => {
      const top = rowTop(i);
      const rowBox = { y: top, height: ROW_HEIGHT };

      runs.push({
        page,
        ...rowBox,
        x: COL.date.x,
        width: COL.date.width,
        text: fmtShortYearDate(row.contactDate),
      });

      const employerCell = row.personContacted
        ? `${row.employerName} — Attn: ${row.personContacted}`
        : row.employerName;
      runs.push({
        page,
        ...rowBox,
        x: COL.employer.x,
        width: COL.employer.width,
        text: employerCell,
        wrap: true,
        maxLines: 2,
      });

      runs.push({
        page,
        ...rowBox,
        x: COL.address.x,
        width: COL.address.width,
        text: row.employerAddress,
        wrap: true,
        maxLines: 2,
      });

      runs.push({
        page,
        ...rowBox,
        x: COL.typeOfWork.x,
        width: COL.typeOfWork.width,
        text: row.typeOfWork,
        wrap: true,
        maxLines: 2,
      });

      const code = methodLegendCode(row.methodOfContact);
      const methodResultText = row.resultShort ? `${code} / ${row.resultShort}` : code;
      runs.push({
        page,
        ...rowBox,
        x: COL.methodResult.x,
        width: COL.methodResult.width,
        text: methodResultText,
      });
    });
  });

  return runs;
}

export async function fillNvNucs4482(
  formBytes: Uint8Array,
  claimant: Claimant,
  weeks: WeekGroup[],
  _opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const template = await PDFDocument.load(formBytes);
  const runs = planNvOverlay(claimant, weeks);
  const pageCount = Math.max(...runs.map((run) => run.page)) + 1;

  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);

  const pages = [];
  for (let i = 0; i < pageCount; i++) {
    const [copied] = await out.copyPages(template, [0]);
    pages.push(out.addPage(copied));
  }

  for (const run of runs) {
    const page = tableAt(pages, run.page);
    const box = { x: run.x, y: run.y, width: run.width, height: run.height };
    if (run.wrap) {
      drawWrappedInBox(page, run.text, box, font, {
        align: run.align,
        maxLines: run.maxLines,
        size: 8,
      });
    } else {
      drawTextInBox(page, run.text, box, font, { align: run.align, size: 9 });
    }
  }

  return out.save();
}

export const nvAdapter: OfficialFormAdapter = {
  id: 'NV_NUCS4482' as FormId,
  stateCode: 'NV',
  kind: 'overlay',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_PAGE,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('NV_NUCS4482'),
  fill: fillNvNucs4482,
};
