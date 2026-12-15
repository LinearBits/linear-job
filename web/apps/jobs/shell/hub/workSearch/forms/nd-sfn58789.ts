import { loadFormTemplate } from './templateAssets';
import type { PDFPage } from 'pdf-lib';
import {
  type Claimant,
  type FillOptions,
  type OfficialFormAdapter,
  chunkIntoForms,
  layoutBlocks,
  tableAt,
} from '../formAdapter';
import { type HorizontalAlign, drawTextInBox, drawWrappedInBox } from '../overlay';
import type { FormId } from '../stateRegistry';
import { type WeekGroup, fmtFormDate } from '../workSearchEntries';

/**
 * North Dakota SFN 58789 "Job Contacts Record" (Job Service North Dakota,
 * Unemployment Insurance, Rev. 08-19) — coordinate-overlay adapter.
 *
 * This template ships with ZERO AcroForm fields (verified: fieldCount 0, no
 * XFA) — it is a flat, print-only PDF, so every value below is drawn at a
 * measured coordinate rather than set on a named field. Coordinates were
 * measured by rendering the bundled blank template at 2x scale and reading
 * pixel offsets of the printed rules/glyphs off the PNG (pixels / 2 = points);
 * every band below was cross-checked against that render, not just the prior
 * layout survey.
 *
 * Template anatomy (single Letter portrait page, 612x792pt):
 * - Header: a "Name" write-in line (underline at y=40pt, x 390-555.5pt) and,
 *   directly below it, an "SSN" write-in line (underline at y=74pt, x
 *   383-556.5pt). The printed Privacy Act notice at the foot of the page
 *   states the SSN is mandatory on paper — this adapter still NEVER writes it;
 *   the claimant must add it by hand.
 * - Body is a FLAT ROW LIST: one 7-column table, 8 identical contact rows,
 *   no week blocks and no week-ending-date column anywhere on the page.
 *   Column x-bands (points, left edge, measured from the table's vertical
 *   rules): Contact Date 40.25-89.75; Employer Name/Address/Telephone
 *   89.75-206.75 (single merged cell); How Contacted 206.75-278.25; Person or
 *   Website Contacted 278.25-377.75; Position Applied For 377.75-444.75; Job
 *   Order Number 444.75-521.25; Application or Resume Submitted? 521.25-589.25.
 *   Row top edges (points, measured from the table's horizontal rules):
 *   196.25, 259.75, 322.25, 385.25, 445.75, 508.75, 568.25, 631.25, with the
 *   table floor at 692.25 — row heights vary slightly (59.5-63.5pt) because
 *   the printed rules are not perfectly even, so each row's own top/bottom is
 *   used rather than a single fixed row height.
 * - "How Contacted" and "Application or Resume Submitted?" are PRE-PRINTED
 *   CHECKBOX GLYPHS, not widgets: 4 stacked boxes per row (In Person /
 *   Telephone / Mail/Fax / Internet) in column 3, and 2 stacked boxes (Yes /
 *   No) in column 7. Every glyph is 6.5pt wide, ~9pt tall, inset 1.25pt from
 *   its column's left rule; the row-relative top offsets of the four column-3
 *   boxes are 4 / 17.5 / 31.5 / 46.5pt, and the two column-7 boxes reuse the
 *   first two of those same offsets (4 / 17.5pt) — this adapter draws an "X"
 *   glyph over the matching printed box rather than writing any text there.
 * - Job Order Number (column 6) is a JSND-assigned identifier this app never
 *   tracks, so it is always left blank, matching the form's own instruction
 *   to leave it blank absent a real job order number.
 * - No claimant address/phone fields and no signature/date-certified block
 *   exist on this form at all.
 *
 * COPY STRATEGY: the template is a single page carrying the entire log (no
 * separate instruction/boilerplate pages to drop), so each copy the claimant
 * needs is produced by copying that one page again into a single output
 * PDFDocument and drawing that copy's chunk of rows onto it — never by
 * re-loading and re-merging whole separate documents.
 *
 * IDENTITY POLICY: only the claimant NAME line is written. SSN is never
 * written (there is no signature or claimant-ID blank on this form to avoid).
 *
 * `opts.flatten` is accepted but is a no-op here: there is no AcroForm to
 * flatten, and the drawn text is already permanent page content the moment
 * it is painted.
 */

const ROWS_PER_COPY = 8;
const WEEKS_PER_COPY = 1;

interface ColumnBand {
  x: number;
  width: number;
}

/** Column x-bands, left edge + width, in points. Exported for the test suite. */
export const ND_COLUMNS: Readonly<
  Record<
    'date' | 'employer' | 'method' | 'person' | 'position' | 'jobOrder' | 'submitted',
    ColumnBand
  >
> = {
  date: { x: 40.25, width: 49.5 },
  employer: { x: 89.75, width: 117 },
  method: { x: 206.75, width: 71.5 },
  person: { x: 278.25, width: 99.5 },
  position: { x: 377.75, width: 67 },
  jobOrder: { x: 444.75, width: 76.5 },
  submitted: { x: 521.25, width: 68 },
};

/** Row top edges, points. The 8th row's bottom is ND_TABLE_BOTTOM. */
const ROW_TOPS = [196.25, 259.75, 322.25, 385.25, 445.75, 508.75, 568.25, 631.25];
const ND_TABLE_BOTTOM = 692.25;

function rowTop(i: number): number {
  return tableAt(ROW_TOPS, i);
}

function rowHeight(i: number): number {
  return (ROW_TOPS[i + 1] ?? ND_TABLE_BOTTOM) - tableAt(ROW_TOPS, i);
}

/** Claimant name underline: y=40pt (bottom edge), x 390-555.5pt. */
const NAME_BOX = { x: 392, y: 27, width: 160, height: 13 };

const CHECKBOX_GLYPH_WIDTH = 6.5;
const CHECKBOX_GLYPH_HEIGHT = 9;
const CHECKBOX_INSET_X = 1.25;
/** Row-relative top offsets of the four "How Contacted" checkbox glyphs. */
const METHOD_OFFSETS_Y = [4, 17.5, 31.5, 46.5];
/** Row-relative top offsets of the two "Submitted?" checkbox glyphs (Yes, No). */
const SUBMITTED_OFFSETS_Y = [4, 17.5];

function checkboxBox(col: ColumnBand, offsetY: number, rowTopY: number) {
  const glyphLeft = col.x + CHECKBOX_INSET_X;
  const centerX = glyphLeft + CHECKBOX_GLYPH_WIDTH / 2;
  const drawWidth = 9;
  return {
    x: centerX - drawWidth / 2,
    y: rowTopY + offsetY - 1,
    width: drawWidth,
    height: CHECKBOX_GLYPH_HEIGHT + 2,
  };
}

/**
 * Best-effort mapping from the app's free-text method of contact to one of
 * the four printed checkboxes. The app currently only ever derives 'Online'
 * or 'Email' (see workSearchEntries.ts#deriveMethod), and both are honestly
 * closest to "Internet" — this form predates email/web as separate options.
 * Returns -1 when the value cannot be classified (left unchecked rather than
 * guessed).
 */
function methodCheckboxIndex(method: string): number {
  const m = method.trim().toLowerCase();
  if (!m) return -1;
  if (/in.?person|walk.?in/.test(m)) return 0; // In Person
  if (/phone|call/.test(m)) return 1; // Telephone
  // Checked before the generic mail/fax test below, since "email" would
  // otherwise match the substring "mail" and be misfiled as Mail/Fax.
  if (/email|online|internet|\bweb\b/.test(m)) return 3; // Internet
  if (/\bmail\b|\bfax\b/.test(m)) return 2; // Mail/Fax
  return 3; // Internet — the closest fit for any other electronic contact.
}

function fullName(claimant: Claimant): string {
  return [
    claimant.firstName.trim(),
    claimant.middleInitial.trim() ? `${claimant.middleInitial.trim()}.` : '',
    claimant.lastName.trim(),
  ]
    .filter(Boolean)
    .join(' ');
}

/** One drawing instruction in VISUAL coordinates (top-left origin, y down). */
export interface NdOverlayRun {
  /** 0-based index into the output copies — this form is one page per copy. */
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  align?: HorizontalAlign;
  /** Starting font size passed to the primitive; omitted uses its default. */
  size?: number;
  /** Wrap across up to two lines instead of shrinking a single line to fit. */
  wrap?: boolean;
}

/**
 * Pure layout planner: claimant + weeks in, an ordered list of draw
 * instructions out. No pdf-lib import here, so this is exhaustively
 * unit-testable without loading the PDF.
 */
export function planNdSfn58789Overlay(claimant: Claimant, weeks: WeekGroup[]): NdOverlayRun[] {
  const runs: NdOverlayRun[] = [];
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_COPY, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );
  const name = fullName(claimant);

  chunks.forEach((chunk, page) => {
    if (name) {
      runs.push({ page, ...NAME_BOX, text: name, align: 'left' });
    }

    const rows = chunk.flatMap((block) => block.rows);
    rows.forEach((row, r) => {
      const top = rowTop(r);
      const height = rowHeight(r);

      runs.push({
        page,
        x: ND_COLUMNS.date.x,
        y: top + 3,
        width: ND_COLUMNS.date.width,
        height: 14,
        text: fmtFormDate(row.contactDate),
        align: 'center',
      });

      const half = height / 2;
      if (row.employerName.trim()) {
        runs.push({
          page,
          x: ND_COLUMNS.employer.x + 2,
          y: top + 2,
          width: ND_COLUMNS.employer.width - 4,
          height: half,
          text: row.employerName,
          wrap: true,
        });
      }
      if (row.employerAddress.trim()) {
        runs.push({
          page,
          x: ND_COLUMNS.employer.x + 2,
          y: top + half,
          width: ND_COLUMNS.employer.width - 4,
          height: half - 2,
          text: row.employerAddress,
          wrap: true,
        });
      }
      // Employer telephone is never drawn: the app tracks no employer phone
      // number, and blank is the honest "unknown" rather than a guess.

      const methodIdx = methodCheckboxIndex(row.methodOfContact);
      if (methodIdx >= 0) {
        runs.push({
          page,
          ...checkboxBox(ND_COLUMNS.method, tableAt(METHOD_OFFSETS_Y, methodIdx), top),
          text: 'X',
          align: 'center',
          size: 8,
        });
      }

      if (row.personContacted.trim()) {
        runs.push({
          page,
          x: ND_COLUMNS.person.x + 2,
          y: top + 2,
          width: ND_COLUMNS.person.width - 4,
          height: Math.min(height - 4, 28),
          text: row.personContacted,
          wrap: true,
        });
      }

      if (row.typeOfWork.trim()) {
        runs.push({
          page,
          x: ND_COLUMNS.position.x + 2,
          y: top + 2,
          width: ND_COLUMNS.position.width - 4,
          height: Math.min(height - 4, 28),
          text: row.typeOfWork,
          wrap: true,
        });
      }

      // Job Order Number (column 6) is never drawn: it is a JSND-assigned
      // identifier this app has no source for.

      // "Application or Resume Submitted?": every row reaching this adapter
      // already represents a submitted application (partitionEligible only
      // admits submitted statuses), so a non-empty resultShort checks Yes.
      // An empty resultShort (defensive only — should not occur in practice)
      // leaves both boxes unchecked rather than asserting "No" without ever
      // having been told the application was not submitted.
      if (row.resultShort.trim()) {
        runs.push({
          page,
          ...checkboxBox(ND_COLUMNS.submitted, tableAt(SUBMITTED_OFFSETS_Y, 0), top),
          text: 'X',
          align: 'center',
          size: 8,
        });
      }
    });
  });

  return runs;
}

export async function fillNdSfn58789(
  formBytes: Uint8Array,
  claimant: Claimant,
  weeks: WeekGroup[],
  _opts: FillOptions,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const plan = planNdSfn58789Overlay(claimant, weeks);
  // Copy count comes from the layout, never from the drawn runs: a chunk that
  // happens to draw nothing (blank claimant name, no rows) is still a copy the
  // claimant needs.
  const chunks = chunkIntoForms(
    layoutBlocks(weeks, ROWS_PER_COPY, { keepEmptyWeeks: false }),
    WEEKS_PER_COPY,
  );

  const template = await PDFDocument.load(formBytes);
  const output = await PDFDocument.create();
  const helvetica = await output.embedFont(StandardFonts.Helvetica);

  // The template is a single page carrying the whole log — copy it once per
  // copy needed. There are no instruction/boilerplate pages to drop here.
  const pages: PDFPage[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const [copied] = await output.copyPages(template, [0]);
    pages.push(output.addPage(copied));
  }

  for (const run of plan) {
    const page = tableAt(pages, run.page);
    const box = { x: run.x, y: run.y, width: run.width, height: run.height };
    if (run.wrap) {
      drawWrappedInBox(page, run.text, box, helvetica, {
        align: run.align,
        size: run.size,
        maxLines: 2,
      });
    } else {
      drawTextInBox(page, run.text, box, helvetica, { align: run.align, size: run.size });
    }
  }

  // opts.flatten is a no-op: this template has no AcroForm to flatten, and
  // drawn text is already permanent content the instant it is painted.
  return output.save();
}

export const ndAdapter: OfficialFormAdapter = {
  id: 'ND_SFN58789' as FormId,
  stateCode: 'ND',
  kind: 'overlay',
  weeksPerCopy: WEEKS_PER_COPY,
  rowsPerWeek: ROWS_PER_COPY,
  printsWeekEnding: false,
  loadBytes: () => loadFormTemplate('ND_SFN58789'),
  fill: fillNdSfn58789,
};
