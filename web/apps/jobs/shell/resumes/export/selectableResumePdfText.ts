import type { PDFFont, RGB } from 'pdf-lib';
import type { ResumeTextAlignment } from '../data/resumesApi';
import { containsNonWinAnsi, pdfSafeText } from './selectableResumePdfContent';
import {
  fontFor,
  type EmbeddedFonts,
  type FlowLine,
  type FontKey,
  type FontRole,
  type TextRun,
} from './selectableResumePdfDesign';

export type TextMeasure = Pick<PDFFont, 'widthOfTextAtSize'>;

export interface RichSegment {
  text: string;
  font: FontRole;
  color: RGB;
}

export function splitLongWord(
  word: string,
  maxWidth: number,
  size: number,
  font: TextMeasure,
): string[] {
  const chunks: string[] = [];
  let chunk = '';
  for (const character of word) {
    const candidate = chunk + character;
    if (chunk && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      chunks.push(chunk);
      chunk = character;
    } else {
      chunk = candidate;
    }
  }
  if (chunk) chunks.push(chunk);
  return chunks.length > 0 ? chunks : [''];
}

export function wrapWords(
  words: string[],
  maxWidth: number,
  size: number,
  font: TextMeasure,
  initialMaxWidth = maxWidth,
): string[] {
  const lines: string[] = [];
  let current = '';
  let lineMaxWidth = initialMaxWidth;
  for (const rawWord of words) {
    const wordParts =
      font.widthOfTextAtSize(rawWord, size) > lineMaxWidth
        ? splitLongWord(rawWord, lineMaxWidth, size, font)
        : [rawWord];
    for (const part of wordParts) {
      const candidate = current ? `${current} ${part}` : part;
      if (current && font.widthOfTextAtSize(candidate, size) > lineMaxWidth) {
        lines.push(current);
        current = part;
        lineMaxWidth = maxWidth;
      } else {
        current = candidate;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** A face measured with extra space after every character. */
export function trackedMeasure(font: PDFFont, tracking: number): TextMeasure {
  return {
    widthOfTextAtSize: (text: string, size: number) =>
      font.widthOfTextAtSize(text, size) + tracking * [...text].length,
  };
}

export function wrapText(
  text: string,
  maxWidth: number,
  size: number,
  font: TextMeasure,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (!paragraph.trim()) {
      lines.push('');
      continue;
    }
    lines.push(...wrapWords(paragraph.trim().split(/\s+/), maxWidth, size, font));
  }
  return lines.length > 0 ? lines : [''];
}

export function wrapHangingBulletText(
  text: string,
  firstLineWidth: number,
  continuationWidth: number,
  size: number,
  font: PDFFont,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (!paragraph.trim()) {
      lines.push('');
      continue;
    }
    lines.push(
      ...wrapWords(paragraph.trim().split(/\s+/), continuationWidth, size, font, firstLineWidth),
    );
  }
  return lines.length > 0 ? lines : [''];
}

export function measurePdfText(
  fonts: EmbeddedFonts,
  font: FontKey,
  text: string,
  size: number,
  tracking = 0,
): number {
  // Characters outside WinAnsi measure in the Unicode face they will be drawn in.
  const key: FontKey =
    font !== 'unicode' && containsNonWinAnsi(text) && fonts.unicode ? 'unicode' : font;
  const safe = key === 'unicode' ? text : pdfSafeText(text);
  return fontFor(fonts, key).widthOfTextAtSize(safe, size) + tracking * [...text].length;
}

export function wrappedFlowLines(
  text: string,
  {
    width,
    size,
    lineHeight,
    font,
    color,
    alignment,
    inset = 0,
    bullet = false,
    glyph = '•',
  }: {
    width: number;
    size: number;
    lineHeight: number;
    font: FontRole;
    color: RGB;
    alignment: ResumeTextAlignment;
    inset?: number | undefined;
    bullet?: boolean | undefined;
    glyph?: string | undefined;
  },
  fonts: EmbeddedFonts,
): FlowLine[] {
  const fontKey: FontKey = containsNonWinAnsi(text) && fonts.unicode ? 'unicode' : font;
  const safeText = fontKey === 'unicode' ? text : pdfSafeText(text);
  const pdfFont = fontFor(fonts, fontKey);
  // The built-in PDF fonts lack a square glyph. Reserve its width for a vector marker.
  const squareBullet = bullet && glyph === '▪';
  const bulletPrefix = squareBullet ? '  ' : `${glyph} `;
  const prefixWidth = bullet ? pdfFont.widthOfTextAtSize(bulletPrefix, size) : 0;
  const bulletInset = bullet ? Math.max(prefixWidth, 10, size * 1.25) : 0;
  const bodyWidth = Math.max(24, width - inset);
  const firstLineWidth = Math.max(24, bodyWidth - prefixWidth);
  const continuationWidth = Math.max(24, bodyWidth - bulletInset);
  const lines = bullet
    ? wrapHangingBulletText(safeText, firstLineWidth, continuationWidth, size, pdfFont)
    : wrapText(safeText, bodyWidth, size, pdfFont);
  return lines.map((line, index) => ({
    text: bullet && index === 0 ? `${bulletPrefix}${line}` : line,
    ...(squareBullet && index === 0 ? { squareBullet } : {}),
    size,
    lineHeight,
    font: fontKey,
    color,
    alignment,
    inset: inset + (bullet && index > 0 ? bulletInset : 0),
  }));
}

/** Lines in a letter-spaced face (names and headings), measured with the spacing. */
export function trackedFlowLines(
  text: string,
  options: {
    size: number;
    lineHeight: number;
    font: FontRole;
    color: RGB;
    alignment: ResumeTextAlignment;
    tracking: number;
    width: number;
    inset?: number | undefined;
  },
  fonts: EmbeddedFonts,
): FlowLine[] {
  const key: FontKey = containsNonWinAnsi(text) && fonts.unicode ? 'unicode' : options.font;
  const safe = key === 'unicode' ? text : pdfSafeText(text);
  const inset = options.inset ?? 0;
  const face = fontFor(fonts, key);
  const measurer = options.tracking ? trackedMeasure(face, options.tracking) : face;
  return wrapText(safe, Math.max(24, options.width - inset), options.size, measurer).map(
    (line) => ({
      text: line,
      size: options.size,
      lineHeight: options.lineHeight,
      font: key,
      color: options.color,
      alignment: options.alignment,
      inset,
      // Tc also follows the last letter; the line's ink stops one spacing short.
      ...(options.tracking
        ? {
            tracking: options.tracking,
            width: measurer.widthOfTextAtSize(line, options.size) - options.tracking,
          }
        : {}),
    }),
  );
}

/**
 * Wraps text whose words change font mid-line ("**Languages:** Go, Rust"). Each
 * line keeps its words as runs at measured offsets; a run that follows a gap
 * carries its leading space so extracted text reads naturally.
 */
export function richFlowLines(
  segments: RichSegment[],
  {
    width,
    size,
    lineHeight,
    alignment,
    inset = 0,
  }: {
    width: number;
    size: number;
    lineHeight: number;
    alignment: ResumeTextAlignment;
    inset?: number | undefined;
  },
  fonts: EmbeddedFonts,
): FlowLine[] {
  const maxWidth = Math.max(24, width - inset);
  const words: { text: string; font: FontKey; color: RGB; gap: boolean }[] = [];
  for (const segment of segments) {
    const font: FontKey =
      containsNonWinAnsi(segment.text) && fonts.unicode ? 'unicode' : segment.font;
    const safe = font === 'unicode' ? segment.text : pdfSafeText(segment.text);
    const pdfFont = fontFor(fonts, font);
    for (const match of safe.matchAll(/(\s*)(\S+)/g)) {
      const word = match[2]!;
      const parts =
        pdfFont.widthOfTextAtSize(word, size) > maxWidth
          ? splitLongWord(word, maxWidth, size, pdfFont)
          : [word];
      parts.forEach((part, index) =>
        words.push({ text: part, font, color: segment.color, gap: index === 0 && !!match[1] }),
      );
    }
  }

  const lines: FlowLine[] = [];
  let runs: TextRun[] = [];
  let lineText = '';
  let cursor = 0;
  const flush = () => {
    if (runs.length === 0) return;
    lines.push({
      text: lineText,
      size,
      lineHeight,
      font: runs[0]!.font,
      color: runs[0]!.color,
      alignment,
      inset,
      runs,
      width: cursor,
    });
    runs = [];
    lineText = '';
    cursor = 0;
  };
  for (const word of words) {
    const pdfFont = fontFor(fonts, word.font);
    const wordWidth = pdfFont.widthOfTextAtSize(word.text, size);
    const spaceWidth = pdfFont.widthOfTextAtSize(' ', size);
    if (runs.length > 0 && cursor + (word.gap ? spaceWidth : 0) + wordWidth > maxWidth) flush();
    const gap = runs.length > 0 && word.gap;
    const last = runs[runs.length - 1];
    if (last && last.font === word.font && last.color === word.color) {
      last.text += `${gap ? ' ' : ''}${word.text}`;
    } else {
      runs.push({
        text: `${gap ? ' ' : ''}${word.text}`,
        font: word.font,
        color: word.color,
        dx: cursor,
      });
    }
    lineText += `${gap ? ' ' : ''}${word.text}`;
    cursor += (gap ? spaceWidth : 0) + wordWidth;
  }
  flush();
  return lines;
}

/** "•" at the margin with every text line on one hanging indent (Classic Serif). */
export function hangingBulletLines(
  text: string,
  {
    width,
    size,
    lineHeight,
    color,
    inset = 0,
    glyph = '•',
  }: {
    width: number;
    size: number;
    lineHeight: number;
    color: RGB;
    inset?: number | undefined;
    glyph?: string | undefined;
  },
  fonts: EmbeddedFonts,
): FlowLine[] {
  const indent = Math.max(10, size * 1.2);
  const lines = wrappedFlowLines(
    text,
    { width, size, lineHeight, font: 'regular', color, alignment: 'left', inset: inset + indent },
    fonts,
  );
  const first = lines[0];
  if (!first) return lines;
  lines[0] = {
    ...first,
    inset,
    ...(glyph === '▪' ? { squareBullet: true } : {}),
    runs: [
      ...(glyph === '▪' ? [] : [{ text: `${glyph} `, font: 'regular' as const, color, dx: 0 }]),
      { text: first.text, font: first.font, color, dx: indent },
    ],
    width: indent + fontFor(fonts, first.font).widthOfTextAtSize(first.text, size),
  };
  return lines;
}

export function spacerLine(height: number, color: RGB): FlowLine {
  return { text: '', size: 0, lineHeight: height, font: 'regular', color, alignment: 'left' };
}
