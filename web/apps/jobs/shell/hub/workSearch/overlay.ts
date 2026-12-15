import { degrees, type PDFFont, type PDFPage } from 'pdf-lib';
import { fitText, measurerFor, sanitizePdfText } from './formAdapter';

/**
 * Text-overlay primitive for official forms that ship with no AcroForm fields
 * (roughly half of the state work-search logs are print-only tables).
 *
 * Adapter authors work in VISUAL coordinates — origin at the top-left of the
 * page as a reader sees it, x right, y down, in points — so measured
 * coordinates transfer directly from a rendered page image or a pdfplumber
 * dump. This module converts to PDF user space and compensates for a page's
 * /Rotate entry, which several state forms use to present a portrait MediaBox
 * in landscape.
 */

export interface VisualBox {
  /** Left edge, in visual points from the left of the displayed page. */
  x: number;
  /** Top edge, in visual points from the top of the displayed page. */
  y: number;
  width: number;
  height: number;
}

export type HorizontalAlign = 'left' | 'center' | 'right';

export interface DrawTextOptions {
  align?: HorizontalAlign | undefined;
  /** Starting font size; shrinks to `minSize` then ellipsizes. Defaults to 9. */
  size?: number | undefined;
  minSize?: number | undefined;
  /** Inset applied to both sides of the box before fitting. Defaults to 2. */
  padding?: number | undefined;
}

/** Displayed page size, accounting for /Rotate. */
export function visualPageSize(page: PDFPage): { width: number; height: number } {
  const { width, height } = page.getSize();
  const quarterTurns = Math.round(normalizeAngle(page.getRotation().angle) / 90) % 2;
  return quarterTurns === 1 ? { width: height, height: width } : { width, height };
}

function normalizeAngle(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

/**
 * Map a visual baseline point to PDF user space plus the glyph rotation needed
 * for the text to read horizontally on the displayed page. Exported for tests.
 */
export function visualToUserSpace(
  page: PDFPage,
  visualX: number,
  visualBaselineY: number,
): { x: number; y: number; rotation: number } {
  const { width, height } = page.getSize();
  const angle = normalizeAngle(page.getRotation().angle);
  switch (angle) {
    case 90:
      // Displayed landscape: the visual x axis runs along raw +y, and the
      // visual y axis (downward) runs along raw +x.
      return { x: visualBaselineY, y: visualX, rotation: 90 };
    case 180:
      return { x: width - visualX, y: visualBaselineY, rotation: 180 };
    case 270:
      return { x: width - visualBaselineY, y: height - visualX, rotation: 270 };
    default:
      return { x: visualX, y: height - visualBaselineY, rotation: 0 };
  }
}

/**
 * Draw one line of text inside a visual box, shrinking or ellipsizing so it can
 * never overflow into the neighbouring column. Returns the text actually drawn
 * (empty when the input was blank), so callers can assert what was printed.
 */
export function drawTextInBox(
  page: PDFPage,
  text: string,
  box: VisualBox,
  font: PDFFont,
  opts: DrawTextOptions = {},
): string {
  const value = sanitizePdfText(text);
  if (!value) return '';
  const padding = opts.padding ?? 2;
  const maxWidth = Math.max(box.width - padding * 2, 4);
  const startSize = opts.size ?? 9;
  const fitted = fitText(value, maxWidth, measurerFor(font), {
    maxSize: Math.min(startSize, Math.max(box.height - 2, 4)),
    minSize: opts.minSize ?? 5,
  });
  const safeFitted = sanitizePdfText(fitted.text);

  const textWidth = font.widthOfTextAtSize(safeFitted, fitted.fontSize);
  const align = opts.align ?? 'left';
  const offsetX =
    align === 'center'
      ? (box.width - textWidth) / 2
      : align === 'right'
        ? box.width - textWidth - padding
        : padding;

  // Sit the baseline slightly above the box's bottom edge so descenders clear
  // the printed rule beneath the row.
  const baselineFromTop = box.y + Math.min(box.height - 2, (box.height + fitted.fontSize) / 2 - 1);
  const placed = visualToUserSpace(page, box.x + offsetX, baselineFromTop);

  page.drawText(safeFitted, {
    x: placed.x,
    y: placed.y,
    size: fitted.fontSize,
    font,
    rotate: degrees(placed.rotation),
  });
  return safeFitted;
}

/**
 * Draw text wrapped over up to `maxLines` lines inside a visual box. Used for
 * wide employer/address cells on forms whose rows are tall enough for two or
 * three lines. Returns the lines drawn.
 */
export function drawWrappedInBox(
  page: PDFPage,
  text: string,
  box: VisualBox,
  font: PDFFont,
  opts: DrawTextOptions & { maxLines?: number | undefined; lineGap?: number | undefined } = {},
): string[] {
  const value = sanitizePdfText(text);
  if (!value) return [];
  const size = opts.size ?? 8;
  const padding = opts.padding ?? 2;
  const maxWidth = Math.max(box.width - padding * 2, 4);
  const lineHeight = size + (opts.lineGap ?? 1.5);
  const maxLines = Math.max(1, Math.min(opts.maxLines ?? 2, Math.floor(box.height / lineHeight)));

  // Wrap the whole value first, then decide whether it fit — otherwise the
  // truncation marker can never be reached.
  const lines: string[] = [];
  let current = '';
  for (const word of value.split(/\s+/)) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  const visible = lines.slice(0, maxLines);
  const truncated = lines.length > maxLines;

  const drawn: string[] = [];
  visible.forEach((line, i) => {
    const isLast = i === visible.length - 1;
    const rowBox: VisualBox = {
      x: box.x,
      y: box.y + i * lineHeight,
      width: box.width,
      height: lineHeight,
    };
    drawn.push(
      drawTextInBox(page, isLast && truncated ? `${line}…` : line, rowBox, font, {
        ...opts,
        size,
        padding,
      }),
    );
  });
  return drawn.filter(Boolean);
}
