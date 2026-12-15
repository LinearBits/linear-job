import { fitText, sanitizePdfText, tableAt } from './formAdapter';
import type { StateWorkSearchSpec } from './stateRegistry';
import type { IsoDate, WeekGroup } from './workSearchEntries';
import { fmtFormDate } from './workSearchEntries';

/**
 * Self-rendered "Work Search Log" for jurisdictions without a bundled official
 * form. Split into a pure layout planner (unit-testable without parsing PDF
 * bytes) and a thin pdf-lib painter that replays the planned runs with an
 * embedded Helvetica.
 */

export interface GenericLogInput {
  claimantName: string;
  spec: StateWorkSearchSpec;
  weeks: WeekGroup[];
  /** Display date for the "Generated" line. */
  generatedOn: IsoDate;
}

/** y is measured from the TOP of the page; the painter converts to PDF coords. */
interface LogTextRun {
  page: number;
  x: number;
  y: number;
  size: number;
  bold?: boolean;
  text: string;
}

interface LogRule {
  page: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface GenericLogLayout {
  pages: number;
  runs: LogTextRun[];
  rules: LogRule[];
}

const PAGE_WIDTH = 612; // US Letter
const PAGE_HEIGHT = 792;
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const FOOTER_ZONE = 34;

const CELL_SIZE = 7.5;
const LINE_HEIGHT = 9;
const CELL_PAD_Y = 3;

interface Column {
  header: string;
  width: number;
}

/** Widths sum to CONTENT_WIDTH. Exported for the test suite. */
export const COLUMNS: Column[] = [
  // 44pt holds a full 'MM/DD/YYYY' at CELL_SIZE, so dates never shrink.
  { header: 'Date', width: 44 },
  { header: 'Employer', width: 100 },
  { header: 'Address / website', width: 98 },
  { header: 'Person contacted', width: 70 },
  { header: 'Method', width: 46 },
  { header: 'Position / type of work', width: 96 },
  { header: 'Result', width: 78 },
];

type Measure = (text: string, size: number) => number;

/** Conservative Helvetica estimate so default plans never under-wrap badly. */
const approxMeasure: Measure = (text, size) => text.length * size * 0.55;

function wrap(text: string, width: number, size: number, measure: Measure): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, size) <= width || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines;
}

export function planGenericLogLayout(
  input: GenericLogInput,
  measure: Measure = approxMeasure,
): GenericLogLayout {
  const runs: LogTextRun[] = [];
  const rules: LogRule[] = [];
  let page = 1;
  let y = MARGIN;

  const bottomLimit = () => PAGE_HEIGHT - MARGIN - FOOTER_ZONE;
  const newPage = () => {
    page += 1;
    y = MARGIN;
  };

  const colX: number[] = [];
  let acc = MARGIN;
  for (const col of COLUMNS) {
    colX.push(acc);
    acc += col.width;
  }

  // Header (page 1 only)
  runs.push({
    page,
    x: MARGIN,
    y,
    size: 14,
    bold: true,
    text: `Work Search Log — ${input.spec.name}`,
  });
  y += 20;
  runs.push({
    page,
    x: MARGIN,
    y,
    size: 9,
    text: `Claimant: ${input.claimantName.trim() || '________________________'}`,
  });
  runs.push({
    page,
    x: MARGIN + 280,
    y,
    size: 9,
    text: 'ID / SSN: ____________________ (fill in by hand)',
  });
  y += 13;
  const requirement =
    input.spec.minActivitiesLabel ?? `${input.spec.minActivitiesPerWeek} activities per week`;
  runs.push({ page, x: MARGIN, y, size: 8, text: `State requirement: ${requirement}` });
  runs.push({
    page,
    x: PAGE_WIDTH - MARGIN - 130,
    y,
    size: 8,
    text: `Generated ${fmtFormDate(input.generatedOn)}`,
  });
  y += 16;

  const columnHeaderHeight = 12;
  const weekHeadingHeight = 16;

  for (const week of input.weeks) {
    const rowBlocks = week.entries.map((row) => {
      const cells = [
        fmtFormDate(row.contactDate),
        row.employerName,
        row.employerAddress,
        row.personContacted,
        row.methodOfContact,
        row.typeOfWork,
        row.resultLong,
      ].map((text, i) => wrap(text, tableAt(COLUMNS, i).width - 6, CELL_SIZE, measure));
      const lines = Math.max(...cells.map((c) => c.length));
      return { cells, height: lines * LINE_HEIGHT + CELL_PAD_Y * 2 };
    });

    // Keep the week heading attached to its column header and first row.
    const leadHeight =
      weekHeadingHeight +
      columnHeaderHeight +
      (rowBlocks[0]?.height ?? LINE_HEIGHT + CELL_PAD_Y * 2);
    if (y + leadHeight > bottomLimit()) newPage();

    const count = week.entries.length;
    const deficiency = week.deficient ? ' — below the state minimum' : '';
    runs.push({
      page,
      x: MARGIN,
      y,
      size: 9,
      bold: true,
      text: `Week ending ${fmtFormDate(week.weekEnding)} — ${count} ${count === 1 ? 'activity' : 'activities'}${deficiency}`,
    });
    y += weekHeadingHeight;

    COLUMNS.forEach((col, i) => {
      runs.push({ page, x: tableAt(colX, i), y, size: 7, bold: true, text: col.header });
    });
    y += columnHeaderHeight;
    rules.push({ page, x1: MARGIN, y1: y - 3, x2: MARGIN + CONTENT_WIDTH, y2: y - 3 });

    if (week.entries.length === 0) {
      runs.push({
        page,
        x: MARGIN,
        y,
        size: CELL_SIZE,
        text: 'No activities recorded on this platform for this week.',
      });
      y += LINE_HEIGHT + CELL_PAD_Y * 2;
      rules.push({ page, x1: MARGIN, y1: y - 3, x2: MARGIN + CONTENT_WIDTH, y2: y - 3 });
      y += 10;
      continue;
    }

    rowBlocks.forEach((block) => {
      // Rows never split across pages; move the whole row when it doesn't fit.
      if (y + block.height > bottomLimit()) {
        newPage();
        COLUMNS.forEach((col, i) => {
          runs.push({
            page,
            x: tableAt(colX, i),
            y,
            size: 7,
            bold: true,
            text: `${col.header} (cont.)`,
          });
        });
        y += columnHeaderHeight;
        rules.push({ page, x1: MARGIN, y1: y - 3, x2: MARGIN + CONTENT_WIDTH, y2: y - 3 });
      }
      block.cells.forEach((lines, i) => {
        lines.forEach((line, li) => {
          if (!line) return;
          // Wrapping alone can't contain a single token wider than its column
          // (a long hostname, a run-on job title). Nothing clips a drawn run,
          // so fit each line the way official-form cells are fitted: shrink,
          // then ellipsize.
          const fitted = fitText(line, tableAt(COLUMNS, i).width - 6, measure, {
            maxSize: CELL_SIZE,
            minSize: 5,
          });
          runs.push({
            page,
            x: tableAt(colX, i),
            y: y + CELL_PAD_Y + li * LINE_HEIGHT,
            size: fitted.fontSize,
            text: fitted.text,
          });
        });
      });
      y += block.height;
      rules.push({ page, x1: MARGIN, y1: y - 1, x2: MARGIN + CONTENT_WIDTH, y2: y - 1 });
    });
    y += 12;
  }

  // Disclaimer above the footer of the last page.
  const disclaimer =
    'Generated from application history in LinearBits Jobs. Verify against your state’s certification requirements before submitting.';
  if (y + 14 > bottomLimit()) newPage();
  runs.push({ page, x: MARGIN, y, size: 7, text: disclaimer });

  const pages = page;
  for (let p = 1; p <= pages; p++) {
    runs.push({
      page: p,
      x: PAGE_WIDTH - MARGIN - 60,
      y: PAGE_HEIGHT - MARGIN,
      size: 8,
      text: `Page ${p} of ${pages}`,
    });
  }

  return { pages, runs, rules };
}

export async function buildGenericWorkSearchLog(input: GenericLogInput): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const layout = planGenericLogLayout(input, (text, size) =>
    regular.widthOfTextAtSize(sanitizePdfText(text), size),
  );

  const pages = Array.from({ length: layout.pages }, () => doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]));
  const ink = rgb(0.1, 0.1, 0.12);
  const lineColor = rgb(0.75, 0.75, 0.78);

  for (const run of layout.runs) {
    tableAt(pages, run.page - 1).drawText(sanitizePdfText(run.text), {
      x: run.x,
      // Planner y is the top of the line; convert to a baseline in PDF coords.
      y: PAGE_HEIGHT - run.y - run.size,
      size: run.size,
      font: run.bold ? bold : regular,
      color: ink,
    });
  }
  for (const rule of layout.rules) {
    tableAt(pages, rule.page - 1).drawLine({
      start: { x: rule.x1, y: PAGE_HEIGHT - rule.y1 },
      end: { x: rule.x2, y: PAGE_HEIGHT - rule.y2 },
      thickness: 0.5,
      color: lineColor,
    });
  }

  return doc.save();
}
