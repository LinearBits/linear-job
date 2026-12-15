import unifontUrl from '@fontsource/unifont/files/unifont-latin-400-normal.woff2?url';
import {
  PDFDocument,
  StandardFonts,
  rgb,
  setCharacterSpacing,
  type PDFFont,
  type RGB,
} from 'pdf-lib';
import type {
  ResumeFontFamily,
  ResumeMapping,
  ResumeSectionId,
  ResumeTextAlignment,
} from '../data/resumesApi';
import {
  catalogTemplate,
  mixWithWhite,
  resolveTemplateDesign,
  type ResolvedTemplateDesign,
  type TemplateDates,
  type TemplateHeader,
  type TemplateHeading,
  type TemplateLayout,
} from '../templates/templateCatalog';
import {
  LINE_HEIGHT_MULTIPLIERS,
  MAX_PAGES,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  SECTION_GAPS,
  containsNonWinAnsi,
  createSelectableResumeContent,
  inlineText,
  marginPoints,
  pdfSafeText,
  resolveSelectableResumePdfTheme,
  winAnsiGlyph,
  type SelectableResumeContent,
  type SelectableResumeEntry,
  type SelectableResumeParagraph,
  type SelectableResumePdfTheme,
  type SelectableResumeSection,
} from './selectableResumePdfContent';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';

export {
  createSelectableResumeContent,
  resolveSelectableResumePdfTheme,
  type SelectableResumeContent,
  type SelectableResumePdfTheme,
};

type FontRole = 'regular' | 'bold' | 'italic' | 'display' | 'name';
type FontKey = FontRole | 'unicode';

interface EmbeddedFonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  /** Name and section-title face (Classic Serif's Times Bold); falls back to bold. */
  display?: PDFFont;
  /** "Your original"'s name face, when the file set its name apart; falls back to display. */
  name?: PDFFont;
  unicode?: PDFFont;
}

interface TextRun {
  text: string;
  font: FontKey;
  color: RGB;
  /** A run set smaller or larger than its line (flush-right dates). */
  size?: number | undefined;
  /** Extra space after each character, in points (letter-spaced names and headings). */
  tracking?: number | undefined;
  /** Offset from the line's left edge. */
  dx: number;
}

interface TextCommand {
  kind: 'text';
  text: string;
  x: number;
  y: number;
  size: number;
  font: FontKey;
  color: RGB;
  /** Character spacing (Tc), in points. */
  tracking?: number | undefined;
}

interface RuleCommand {
  kind: 'rule';
  startX: number;
  endX: number;
  y: number;
  thickness: number;
  color: RGB;
  dash?: number[] | undefined;
}

/** A filled box: a side panel, a header band, a tinted heading, an accent bar. */
interface RectCommand {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  color: RGB;
}

/** A timeline stop. */
interface DotCommand {
  kind: 'dot';
  x: number;
  y: number;
  radius: number;
  color: RGB;
}

type DrawCommand = TextCommand | RuleCommand | RectCommand | DotCommand;

interface FlowLine {
  text: string;
  size: number;
  lineHeight: number;
  font: FontKey;
  color: RGB;
  alignment: ResumeTextAlignment;
  inset?: number;
  /** Mixed-font segments drawn at offsets; `width` is their combined width. */
  runs?: TextRun[] | undefined;
  width?: number | undefined;
  tracking?: number | undefined;
}

function hexToRgb(value: string): RGB {
  const parsed = Number.parseInt(value.slice(1), 16);
  return rgb(((parsed >> 16) & 255) / 255, ((parsed >> 8) & 255) / 255, (parsed & 255) / 255);
}

function splitLongWord(word: string, maxWidth: number, size: number, font: TextMeasure): string[] {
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

function wrapWords(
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

type TextMeasure = Pick<PDFFont, 'widthOfTextAtSize'>;

/** A face measured with extra space after every character. */
function trackedMeasure(font: PDFFont, tracking: number): TextMeasure {
  return {
    widthOfTextAtSize: (text: string, size: number) =>
      font.widthOfTextAtSize(text, size) + tracking * [...text].length,
  };
}

function wrapText(text: string, maxWidth: number, size: number, font: TextMeasure): string[] {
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

function wrapHangingBulletText(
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

function fontFor(fonts: EmbeddedFonts, key: FontKey): PDFFont {
  if (key === 'unicode') return fonts.unicode ?? fonts.regular;
  if (key === 'display') return fonts.display ?? fonts.bold;
  if (key === 'name') return fonts.name ?? fonts.display ?? fonts.bold;
  return fonts[key];
}

function wrappedFlowLines(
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
  const bulletPrefix = `${glyph} `;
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
    size,
    lineHeight,
    font: fontKey,
    color,
    alignment,
    inset: inset + (bullet && index > 0 ? bulletInset : 0),
  }));
}

interface RichSegment {
  text: string;
  font: FontRole;
  color: RGB;
}

/**
 * Wraps text whose words change font mid-line ("**Languages:** Go, Rust"). Each
 * line keeps its words as runs at measured offsets; a run that follows a gap
 * carries its leading space so extracted text reads naturally.
 */
function richFlowLines(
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
function hangingBulletLines(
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
    runs: [
      { text: `${glyph} `, font: 'regular', color, dx: 0 },
      { text: first.text, font: first.font, color, dx: indent },
    ],
    width: indent + fontFor(fonts, first.font).widthOfTextAtSize(first.text, size),
  };
  return lines;
}

function spacerLine(height: number, color: RGB): FlowLine {
  return { text: '', size: 0, lineHeight: height, font: 'regular', color, alignment: 'left' };
}

function embeddedFontNames(family: ResumeFontFamily): {
  regular: StandardFonts;
  bold: StandardFonts;
  italic: StandardFonts;
} {
  if (family === 'serif') {
    return {
      regular: StandardFonts.TimesRoman,
      bold: StandardFonts.TimesRomanBold,
      italic: StandardFonts.TimesRomanItalic,
    };
  }
  if (family === 'mono') {
    return {
      regular: StandardFonts.Courier,
      bold: StandardFonts.CourierBold,
      italic: StandardFonts.CourierOblique,
    };
  }
  return {
    regular: StandardFonts.Helvetica,
    bold: StandardFonts.HelveticaBold,
    italic: StandardFonts.HelveticaOblique,
  };
}

/** A section title in the template's (or the file's) heading case. */
function renderedSectionTitle(theme: SelectableResumePdfTheme, title: string): string {
  const headingCase = theme.source?.headingCase ?? theme.design?.headingCase ?? 'upper';
  if (headingCase === 'upper') return title.toUpperCase();
  // CSS `capitalize`: the first letter of each word, the rest as written.
  if (headingCase === 'title') {
    return title.replace(
      /(^|\s)(\p{L})/gu,
      (_, gap: string, letter: string) => gap + letter.toUpperCase(),
    );
  }
  return title;
}

function contentRequiresUnicodeFont(content: SelectableResumeContent): boolean {
  return containsNonWinAnsi(
    JSON.stringify({
      header: content.header,
      sections: content.sections,
      renderedSectionTitles: content.sections.map((section) =>
        renderedSectionTitle(content.theme, section.title),
      ),
    }),
  );
}

async function loadUnicodeFontBytes(): Promise<Uint8Array> {
  const response = await fetch(unifontUrl);
  if (!response.ok) {
    throw new Error(`Unable to load the Unicode PDF font (${response.status})`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** One template's drawing parameters: a catalog design, or "Your original". */
interface PdfDesign {
  layout: TemplateLayout;
  header: TemplateHeader;
  headerAlign: ResumeTextAlignment;
  heading: TemplateHeading;
  /** Points of extra space per character. */
  headingTracking: number;
  nameTracking: number;
  dates: TemplateDates;
  sidebar: Set<ResumeSectionId>;
  nameSize: number;
  headingSize: number;
  bodySize: number;
  metaSize: number;
  lineSpacing: number;
  margin: number;
  bodyFamily: ResumeFontFamily;
  displayFamily: ResumeFontFamily;
  nameFamily: ResumeFontFamily;
  headingFace: 'bold' | 'regular' | 'italic';
  nameBold: boolean;
  colors: ResolvedTemplateDesign['colors'];
  metaItalic: boolean;
  bullet: string;
  runningHeader: boolean;
  pageNumbers: boolean;
  /** "Your original" prints the furniture its file had; templates only once a résumé runs long. */
  furnitureAlways: boolean;
  /** Classic Serif restarts a section that spills over under "<Title> Continued". */
  continuedHeadings: boolean;
}

function pdfDesignFor(theme: SelectableResumePdfTheme): PdfDesign {
  const source = theme.source;
  if (source) {
    return {
      layout: 'single',
      header: theme.headerAlignment === 'center' ? 'center' : 'left',
      headerAlign: theme.headerAlignment,
      heading: source.headingRule ? 'rule' : 'plain',
      headingTracking: 0,
      nameTracking: 0,
      dates: source.datesRight ? 'right' : 'inline',
      sidebar: new Set(),
      nameSize: source.nameSize,
      headingSize: source.headingSize,
      bodySize: source.bodySize,
      metaSize: source.metaSize,
      lineSpacing: source.lineSpacing ?? LINE_HEIGHT_MULTIPLIERS[theme.lineHeight],
      margin: marginPoints(theme),
      bodyFamily: theme.fontFamily,
      displayFamily: source.headingFamily,
      nameFamily: source.nameFamily,
      headingFace: source.headingBold ? 'bold' : 'regular',
      nameBold: true,
      colors: {
        text: source.textColor,
        muted: source.metaColor,
        accent: theme.accentColor,
        name: source.nameColor,
        heading: source.headingColor,
        rule: source.ruleColor,
        panel: undefined,
        panelText: source.textColor,
        panelMuted: source.metaColor,
        panelRule: source.ruleColor,
      },
      metaItalic: source.metaItalic,
      bullet: source.bullet,
      runningHeader: source.runningHeader,
      pageNumbers: source.pageNumbers,
      furnitureAlways: true,
      continuedHeadings: false,
    };
  }
  const design = theme.design ?? resolveTemplateDesign(catalogTemplate('classic')!, {});
  return {
    layout: design.layout,
    header: design.header,
    headerAlign: theme.headerAlignment,
    heading: design.heading,
    headingTracking: design.headingTracking * design.headingSize,
    nameTracking: design.nameTracking * design.nameSize,
    dates: design.dates,
    sidebar: new Set(design.sidebar),
    nameSize: design.nameSize,
    headingSize: design.headingSize,
    bodySize: design.bodySize,
    metaSize: design.metaSize,
    lineSpacing: design.lineSpacing,
    margin: design.marginInches * 72,
    bodyFamily: design.bodyFamily,
    displayFamily: design.displayFamily,
    nameFamily: design.displayFamily,
    headingFace: design.headingItalic ? 'italic' : 'bold',
    nameBold: design.nameWeight >= 600,
    colors: design.colors,
    metaItalic: design.metaItalic,
    bullet: winAnsiGlyph(design.bullet, '•'),
    runningHeader: design.runningHeader,
    pageNumbers: design.pageNumbers,
    furnitureAlways: false,
    continuedHeadings: design.id === 'classic-serif',
  };
}

/** Side panel column, the gap beside it, and the inner padding of a filled panel. */
const SIDEBAR_WIDTH = 2.3 * 72;
const COLUMN_GAP = 18;
const PANEL_PADDING = 12;
/** Section titles in the margin column (gutter layouts) and the dates column. */
const TITLE_GUTTER = 1.35 * 72;
const DATE_GUTTER = 1.1 * 72;

interface ColumnColors {
  text: RGB;
  muted: RGB;
  heading: RGB;
  name: RGB;
  rule: RGB;
  accent: RGB;
  /** Tinted heading boxes. */
  tint: RGB;
}

interface Column extends ColumnColors {
  left: number;
  width: number;
  pageIndex: number;
  cursorY: number;
  /** Sections drawn so far (numbered headings). */
  sections: number;
}

interface MeasuredRun {
  text: string;
  font: FontKey;
  width: number;
}

function buildDrawCommands(
  content: SelectableResumeContent,
  fonts: EmbeddedFonts,
): { pages: DrawCommand[][]; truncated: boolean } {
  const { theme, header } = content;
  const design = pdfDesignFor(theme);
  const margin = design.margin;
  const pageLeft = margin;
  const pageRight = PAGE_WIDTH - margin;
  const fullWidth = pageRight - pageLeft;
  const bottom = margin;
  const top = PAGE_HEIGHT - margin;
  const bodySize = design.bodySize;
  const lineHeight = bodySize * design.lineSpacing;
  const metaSize = design.metaSize;
  const metaLineHeight = lineHeight * 0.92;
  const headingSize = design.headingSize;
  const headingLineHeight = headingSize * 1.22;
  const sectionGap = SECTION_GAPS[theme.sectionSpacing];
  const metaFont: FontRole = design.metaItalic ? 'italic' : 'regular';
  const bulletGlyph = design.bullet;
  const accent = hexToRgb(design.colors.accent);
  const mainColors: ColumnColors = {
    text: hexToRgb(design.colors.text),
    muted: hexToRgb(design.colors.muted),
    heading: hexToRgb(design.colors.heading),
    name: hexToRgb(design.colors.name),
    rule: hexToRgb(design.colors.rule),
    accent,
    tint: hexToRgb(mixWithWhite(design.colors.accent, 0.12)),
  };
  // A solid panel writes in white; a tinted one keeps the page's colours.
  const solidPanel = Boolean(design.colors.panel) && design.colors.panelText === '#ffffff';
  const panelColors: ColumnColors = solidPanel
    ? {
        text: hexToRgb(design.colors.panelText),
        muted: hexToRgb(design.colors.panelMuted),
        heading: hexToRgb(design.colors.panelText),
        name: hexToRgb(design.colors.panelText),
        rule: hexToRgb(design.colors.panelRule),
        accent: hexToRgb(design.colors.panelText),
        tint: hexToRgb(mixWithWhite(design.colors.accent, 0.7)),
      }
    : mainColors;
  const pages: DrawCommand[][] = [[]];
  /** Fills painted under everything else on their page (panels, the header band). */
  const backgrounds: RectCommand[][] = [[]];
  let pageLimitReached = false;

  const newColumn = (left: number, width: number, colors: ColumnColors): Column => ({
    ...colors,
    left,
    width,
    pageIndex: 0,
    cursorY: top,
    sections: 0,
  });
  let col = newColumn(pageLeft, fullWidth, mainColors);

  const advancePage = () => {
    if (col.pageIndex + 1 >= pages.length) {
      if (pages.length >= MAX_PAGES) {
        pageLimitReached = true;
        return false;
      }
      pages.push([]);
      backgrounds.push([]);
    }
    col.pageIndex += 1;
    col.cursorY = top;
    return true;
  };
  const ensureSpace = (height: number) => {
    if (pageLimitReached) return false;
    return col.cursorY - height >= bottom || advancePage();
  };
  const addGap = (height: number) => {
    if (pageLimitReached) return;
    col.cursorY = Math.max(bottom, col.cursorY - height);
  };
  const push = (command: DrawCommand) => {
    pages[col.pageIndex]!.push(command);
  };
  const measure = (font: FontKey, text: string, size: number, tracking = 0) => {
    // Characters outside WinAnsi measure in the Unicode face they will be drawn in.
    const key: FontKey =
      font !== 'unicode' && containsNonWinAnsi(text) && fonts.unicode ? 'unicode' : font;
    const safe = key === 'unicode' ? text : pdfSafeText(text);
    return fontFor(fonts, key).widthOfTextAtSize(safe, size) + tracking * [...text].length;
  };
  const xForLine = (line: FlowLine) => {
    const inset = line.inset ?? 0;
    const boxLeft = col.left + inset;
    const boxWidth = col.width - inset;
    const measured = line.width ?? measure(line.font, line.text, line.size, line.tracking);
    if (line.alignment === 'center') return boxLeft + Math.max(0, (boxWidth - measured) / 2);
    if (line.alignment === 'right') return boxLeft + Math.max(0, boxWidth - measured);
    return boxLeft;
  };
  const drawFlowLines = (lines: FlowLine[], keepTogether = true) => {
    const totalHeight = lines.reduce((sum, line) => sum + line.lineHeight, 0);
    const maximumPageContent = top - bottom;
    if (keepTogether && totalHeight <= maximumPageContent && !ensureSpace(totalHeight)) {
      return false;
    }
    for (const line of lines) {
      if (!ensureSpace(line.lineHeight)) return false;
      col.cursorY -= line.size;
      const x = xForLine(line);
      if (line.runs) {
        for (const run of line.runs) {
          push({
            kind: 'text',
            text: run.text,
            x: x + run.dx,
            y: col.cursorY,
            size: run.size ?? line.size,
            font: run.font,
            color: run.color,
            tracking: run.tracking ?? line.tracking,
          });
        }
      } else if (line.text) {
        push({
          kind: 'text',
          text: line.text,
          x,
          y: col.cursorY,
          size: line.size,
          font: line.font,
          color: line.color,
          tracking: line.tracking,
        });
      }
      col.cursorY -= Math.max(0, line.lineHeight - line.size);
    }
    return true;
  };
  const linesFor = (
    text: string,
    options: {
      size?: number;
      lineHeight?: number;
      font?: FontRole;
      color?: RGB;
      alignment?: ResumeTextAlignment;
      inset?: number | undefined;
      bullet?: boolean | undefined;
      width?: number | undefined;
    } = {},
  ) =>
    wrappedFlowLines(
      text,
      {
        width: options.width ?? col.width,
        size: options.size ?? bodySize,
        lineHeight: options.lineHeight ?? lineHeight,
        font: options.font ?? 'regular',
        color: options.color ?? col.text,
        alignment: options.alignment ?? 'left',
        inset: options.inset,
        bullet: options.bullet,
        glyph: bulletGlyph,
      },
      fonts,
    );
  /** Lines in a letter-spaced face (names and headings), measured with the spacing. */
  const trackedLines = (
    text: string,
    options: {
      size: number;
      lineHeight: number;
      font: FontRole;
      color: RGB;
      alignment: ResumeTextAlignment;
      tracking: number;
      width?: number | undefined;
      inset?: number | undefined;
    },
  ): FlowLine[] => {
    const key: FontKey = containsNonWinAnsi(text) && fonts.unicode ? 'unicode' : options.font;
    const safe = key === 'unicode' ? text : pdfSafeText(text);
    const inset = options.inset ?? 0;
    const face = fontFor(fonts, key);
    const measurer = options.tracking ? trackedMeasure(face, options.tracking) : face;
    return wrapText(
      safe,
      Math.max(24, (options.width ?? col.width) - inset),
      options.size,
      measurer,
    ).map((line) => ({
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
    }));
  };

  // ── header ────────────────────────────────────────────────────────────
  const headerAlign: ResumeTextAlignment = design.header === 'split' ? 'left' : design.headerAlign;
  const drawHeaderLines = (
    colors: { name: RGB; text: RGB; contact: RGB },
    width: number,
    withContact: boolean,
  ) => {
    drawFlowLines(
      trackedLines(header.name, {
        size: design.nameSize,
        lineHeight: design.nameSize * 1.12,
        font: 'name',
        color: colors.name,
        alignment: headerAlign,
        tracking: design.nameTracking,
        width,
      }),
    );
    if (header.headline) {
      addGap(2);
      drawFlowLines(
        linesFor(header.headline, {
          size: bodySize * 1.05,
          font: 'bold',
          color: colors.text,
          alignment: headerAlign,
          width,
        }),
      );
    }
    if (header.tagline) {
      addGap(2);
      drawFlowLines(
        linesFor(header.tagline, { color: colors.text, alignment: headerAlign, width }),
      );
    }
    if (withContact && header.contact) {
      addGap(4);
      drawFlowLines(
        linesFor(header.contact, {
          size: bodySize * 0.9,
          lineHeight: Math.max(10, lineHeight * 0.9),
          color: colors.contact,
          alignment: headerAlign,
          width,
        }),
      );
    }
    if (withContact && header.links) {
      drawFlowLines(
        linesFor(header.links, {
          size: Math.max(7.5, bodySize * 0.78),
          lineHeight: Math.max(9.5, lineHeight * 0.74),
          color: accent,
          alignment: headerAlign,
          width,
        }),
      );
    }
  };

  if (design.header === 'band') {
    // The accent band runs to the page edges; the name and contact sit on it in white.
    const pad = Math.min(30, Math.max(20, margin * 0.6));
    col.cursorY = PAGE_HEIGHT - pad;
    const white = hexToRgb('#ffffff');
    drawHeaderLines(
      { name: white, text: white, contact: hexToRgb(mixWithWhite(design.colors.accent, 0.18)) },
      fullWidth,
      true,
    );
    const bandBottom = col.cursorY - pad * 0.7;
    backgrounds[0]!.push({
      kind: 'rect',
      x: 0,
      y: bandBottom,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT - bandBottom,
      color: accent,
    });
    col.cursorY = Math.min(top, bandBottom - sectionGap);
  } else if (design.header === 'split') {
    // Name, headline and tagline on the left; contact stacked against the right margin.
    const startY = col.cursorY;
    const leftShare = 0.6;
    drawHeaderLines(
      { name: col.name, text: col.text, contact: col.text },
      fullWidth * leftShare,
      false,
    );
    const leftBottom = col.cursorY;
    col.cursorY = startY;
    const items = header.contactItems?.length
      ? header.contactItems
      : header.contact
        ? [header.contact]
        : [];
    for (const item of items) {
      drawFlowLines(
        linesFor(item, {
          size: metaSize,
          lineHeight: metaSize * 1.38,
          color: col.text,
          alignment: 'right',
          inset: fullWidth * leftShare + 12,
        }),
      );
    }
    col.cursorY = Math.min(leftBottom, col.cursorY);
    addGap(sectionGap);
  } else {
    drawHeaderLines({ name: col.name, text: col.text, contact: col.text }, fullWidth, true);
    addGap(sectionGap);
  }
  const bodyTop = col.cursorY;

  // ── columns ───────────────────────────────────────────────────────────
  const side =
    design.layout === 'sidebar-left' ? 'left' : design.layout === 'sidebar-right' ? 'right' : null;
  const mainColumn = side
    ? newColumn(
        side === 'left' ? pageLeft + SIDEBAR_WIDTH + COLUMN_GAP : pageLeft,
        fullWidth - SIDEBAR_WIDTH - COLUMN_GAP,
        mainColors,
      )
    : newColumn(pageLeft, fullWidth, mainColors);
  mainColumn.cursorY = bodyTop;
  const panelInset = design.colors.panel ? PANEL_PADDING : 0;
  const sideColumn = side
    ? newColumn(
        side === 'left' ? pageLeft : pageRight - SIDEBAR_WIDTH + panelInset,
        SIDEBAR_WIDTH - panelInset,
        panelColors,
      )
    : null;
  if (sideColumn) sideColumn.cursorY = bodyTop;

  // ── section headings ──────────────────────────────────────────────────
  const gutterTitles = design.layout === 'gutter';
  const dateColumn = design.dates === 'gutter' || design.dates === 'timeline';
  const headingLinesFor = (section: SelectableResumeSection, width: number): FlowLine[] => {
    const title = renderedSectionTitle(theme, section.title);
    const style = design.heading;
    // A title word wider than its column (a long word in a margin column) sets
    // the title smaller rather than breaking mid-word.
    const room = width - (style === 'bar' ? 9 : style === 'box' ? 6 : 0);
    const widest = Math.max(
      0,
      ...title
        .split(/\s+/)
        .map((word) => measure('display', word, headingSize, design.headingTracking)),
    );
    const size = widest > room ? Math.max(7, (headingSize * room) / widest) : headingSize;
    const options = {
      size,
      lineHeight: size * 1.22,
      font: 'display' as const,
      color: col.heading,
      alignment: style === 'ornament' && !gutterTitles ? ('center' as const) : section.alignment,
      tracking: (design.headingTracking * size) / headingSize,
      width,
      inset: style === 'bar' ? 9 : style === 'box' ? 6 : 0,
    };
    if (style !== 'numbered') return trackedLines(title, options);
    const number = String(col.sections).padStart(2, '0');
    const lead = measure('display', number, headingSize) + headingSize * 0.7;
    const lines = trackedLines(title, { ...options, alignment: 'left', inset: lead });
    const first = lines[0];
    if (first) {
      lines[0] = {
        ...first,
        inset: 0,
        runs: [
          { text: number, font: 'display', color: col.accent, dx: 0, tracking: 0 },
          {
            text: first.text,
            font: first.font,
            color: first.color,
            dx: lead,
            tracking: first.tracking,
          },
        ],
        width: lead + (first.width ?? measure(first.font, first.text, headingSize)),
      };
    }
    return lines;
  };
  const ruleAcross = (left: number, right: number, y: number) => {
    const style = design.heading;
    if (style === 'double') {
      push({ kind: 'rule', startX: left, endX: right, y, thickness: 0.5, color: col.rule });
      push({ kind: 'rule', startX: left, endX: right, y: y - 2, thickness: 0.5, color: col.rule });
      return;
    }
    push({
      kind: 'rule',
      startX: left,
      endX: right,
      y,
      thickness: 0.75,
      color: col.rule,
      ...(style === 'dashed' ? { dash: [2.5, 2] } : {}),
    });
  };
  const ruled = (style: TemplateHeading) =>
    style === 'rule' || style === 'double' || style === 'dashed';

  const drawSectionHeading = (lines: FlowLine[], firstBlockLines: FlowLine[]) => {
    const style = design.heading;
    const titleHeight = lines.reduce((sum, line) => sum + line.lineHeight, 0);
    const decoration = ruled(style) ? 7 : style === 'box' ? 7 : 3;
    const firstBlockHeight = firstBlockLines.reduce((sum, line) => sum + line.lineHeight, 0);
    const keepWithFirstBlock =
      titleHeight + decoration + firstBlockHeight <= top - bottom
        ? firstBlockHeight
        : (firstBlockLines[0]?.lineHeight ?? 0);
    if (!ensureSpace(titleHeight + decoration + keepWithFirstBlock)) return false;
    const before = col.cursorY;
    if (style === 'box') {
      push({
        kind: 'rect',
        x: col.left,
        y: before - titleHeight - 3,
        width: col.width,
        height: titleHeight + 4,
        color: col.tint,
      });
      col.cursorY -= 1;
    }
    if (!drawFlowLines(lines, false)) return false;
    const after = col.cursorY;
    if (ruled(style)) {
      addGap(1.5);
      if (pageLimitReached) return false;
      ruleAcross(col.left, col.left + col.width, col.cursorY);
      addGap(style === 'double' ? 5.5 : 3.5);
    } else if (style === 'bar') {
      push({
        kind: 'rect',
        x: col.left,
        y: after + 1,
        width: 3,
        height: Math.max(4, before - after - 2),
        color: col.accent,
      });
      addGap(3.5);
    } else if (style === 'ornament') {
      // Hairlines either side of the centred title.
      const first = lines[0];
      if (first) {
        const textLeft = xForLine(first);
        const textRight =
          textLeft + (first.width ?? measure(first.font, first.text, first.size, first.tracking));
        const y = before - first.size + first.size * 0.32;
        if (textLeft - 10 > col.left) {
          push({
            kind: 'rule',
            startX: col.left,
            endX: textLeft - 8,
            y,
            thickness: 0.5,
            color: col.rule,
          });
        }
        if (textRight + 10 < col.left + col.width) {
          push({
            kind: 'rule',
            startX: textRight + 8,
            endX: col.left + col.width,
            y,
            thickness: 0.5,
            color: col.rule,
          });
        }
      }
      addGap(4);
    } else {
      addGap(style === 'box' ? 4 : design.continuedHeadings ? 4 : 3);
    }
    return !pageLimitReached;
  };

  // ── blocks ────────────────────────────────────────────────────────────
  const metaRun = (text: string): MeasuredRun => {
    const font: FontKey = containsNonWinAnsi(text) && fonts.unicode ? 'unicode' : metaFont;
    const safe = font === 'unicode' ? text : pdfSafeText(text);
    return { text: safe, font, width: measure(font, safe, metaSize) };
  };
  const runsOf = (line: FlowLine): TextRun[] =>
    line.runs ?? [
      { text: line.text, font: line.font, color: line.color, dx: 0, tracking: line.tracking },
    ];
  /** A meta-style run flush against the right edge of one of the lines. */
  const withRight = (lines: FlowLine[], index: number, run: MeasuredRun) => {
    const line = lines[index];
    if (!line) return;
    const inset = line.inset ?? 0;
    lines[index] = {
      ...line,
      text: `${line.text} ${run.text}`,
      runs: [
        ...runsOf(line),
        {
          text: run.text,
          font: run.font,
          color: col.muted,
          dx: col.width - inset - run.width,
          size: metaSize,
        },
      ],
      width: col.width - inset,
    };
  };
  /** Dates in the column to the left of a line (gutter and timeline templates). */
  const withGutterDates = (lines: FlowLine[], index: number, dates: string) => {
    const line = lines[index];
    if (!line) return;
    const room = DATE_GUTTER - (design.dates === 'timeline' ? 18 : 8);
    const whole = metaRun(dates);
    const parts =
      whole.width <= room || !dates.includes(' - ')
        ? [whole]
        : [metaRun(`${dates.split(' - ')[0]} -`), metaRun(dates.split(' - ').slice(1).join(' - '))];
    parts.forEach((part, offset) => {
      const at = index + offset;
      if (!lines[at])
        lines.push({
          ...spacerLine(metaLineHeight, col.muted),
          size: metaSize,
          inset: line.inset ?? 0,
        });
      const target = lines[at]!;
      const inset = target.inset ?? 0;
      const dx = design.dates === 'timeline' ? -inset + (DATE_GUTTER - 16 - part.width) : -inset;
      lines[at] = {
        ...target,
        runs: [
          { text: part.text, font: part.font, color: col.muted, dx, size: metaSize },
          ...(target.text || target.runs ? runsOf(target) : []),
        ],
        width: col.width - inset,
      };
    });
  };
  const serifBulletGap = Math.max(2, bodySize * 0.3);
  const linesForBlock = (
    block: SelectableResumeEntry | SelectableResumeParagraph,
    alignment: ResumeTextAlignment,
  ): FlowLine[] => {
    const inset = dateColumn ? DATE_GUTTER : 0;
    const muted = (text: string) =>
      linesFor(text, {
        size: metaSize,
        lineHeight: metaLineHeight,
        font: metaFont,
        color: col.muted,
        alignment,
        inset,
      });
    const bullet = (text: string) =>
      alignment === 'left'
        ? hangingBulletLines(
            text,
            {
              width: col.width,
              size: bodySize,
              lineHeight,
              color: col.text,
              glyph: bulletGlyph,
              inset,
            },
            fonts,
          )
        : linesFor(text, { alignment, bullet: true, inset });
    // A narrow side panel has no room beside a line: dates and places go under it.
    const narrow = col.width < 220;
    const dates = block.dates && !dateColumn && !narrow ? metaRun(block.dates) : null;
    const datesBelow = block.dates && !dateColumn && narrow ? block.dates : '';
    const room = (run: MeasuredRun | null) => (run ? col.width - run.width - 12 : col.width);
    if (block.kind === 'paragraph') {
      const result = block.bullet
        ? bullet(block.text)
        : block.lead
          ? richFlowLines(
              [
                { text: block.lead, font: 'bold', color: col.text },
                ...(block.text
                  ? [
                      {
                        text: `${block.leadSeparator ?? ' '}${block.text}`,
                        font: 'regular' as const,
                        color: col.text,
                      },
                    ]
                  : []),
              ],
              { width: room(dates), size: bodySize, lineHeight, alignment, inset },
              fonts,
            )
          : linesFor(block.text, { alignment, width: room(dates), inset });
      if (dates) withRight(result, 0, dates);
      if (datesBelow) result.push(...muted(datesBelow));
      if (block.dates && dateColumn) withGutterDates(result, 0, block.dates);
      if (block.detail) result.push(...muted(block.detail));
      return result;
    }
    const result: FlowLine[] = [];
    const aside = block.aside && !narrow ? metaRun(block.aside) : null;
    let dateLine = -1;
    if (block.primary) {
      const titleRun = aside ?? (block.subtitle ? null : dates);
      const title = linesFor(block.primary, {
        size: bodySize * 1.02,
        font: 'bold',
        alignment,
        width: room(titleRun),
        inset,
      });
      if (titleRun) withRight(title, 0, titleRun);
      if (!block.subtitle) dateLine = 0;
      result.push(...title);
      if (narrow && block.aside) result.push(...muted(block.aside));
    }
    if (block.subtitle) {
      const subtitle = linesFor(block.subtitle, {
        font: 'italic',
        alignment,
        width: room(dates),
        inset,
      });
      if (dates) withRight(subtitle, 0, dates);
      dateLine = result.length;
      result.push(...subtitle);
    }
    if (datesBelow) result.push(...muted(datesBelow));
    if (block.dates && dateColumn) {
      if (dateLine < 0) dateLine = 0;
      if (block.meta) result.push(...muted(block.meta));
      withGutterDates(result, dateLine, block.dates);
    } else if (block.meta) {
      result.push(...muted(block.meta));
    }
    if (block.detail) result.push(...muted(block.detail));
    for (const text of block.bullets) {
      result.push(spacerLine(serifBulletGap, col.text), ...bullet(text));
    }
    return result;
  };
  const blockGap = (block: SelectableResumeEntry | SelectableResumeParagraph) =>
    block.kind === 'entry' ? Math.max(4, bodySize * 0.52) : Math.max(2, bodySize * 0.24);
  const linesHeight = (lines: FlowLine[]) => lines.reduce((sum, line) => sum + line.lineHeight, 0);

  /** A timeline's line down the dates column and a stop at each dated entry. */
  const drawTimeline = (startPage: number, startY: number, firstSize: number) => {
    const x = col.left + DATE_GUTTER - 8;
    const segment = (page: number, from: number, to: number) => {
      if (from - to < 1) return;
      pages[page]!.push({
        kind: 'rect',
        x: x - 0.45,
        y: to,
        width: 0.9,
        height: from - to,
        color: hexToRgb(mixWithWhite(design.colors.accent, 0.45)),
      });
    };
    if (col.pageIndex === startPage) {
      segment(startPage, startY - 2, col.cursorY);
    } else {
      segment(startPage, startY - 2, bottom);
      segment(col.pageIndex, top, col.cursorY);
    }
    pages[startPage]!.push({
      kind: 'dot',
      x,
      y: startY - firstSize * 0.62,
      radius: 2.6,
      color: col.accent,
    });
  };

  // ── sections ──────────────────────────────────────────────────────────
  const drawSections = (sections: SelectableResumeSection[]) => {
    sectionLoop: for (const section of sections) {
      if (pageLimitReached) break;
      col.sections += 1;
      const base = { left: col.left, width: col.width };
      const contentLeft = gutterTitles ? base.left + TITLE_GUTTER : base.left;
      const contentWidth = gutterTitles ? base.width - TITLE_GUTTER : base.width;
      const setArea = (left: number, width: number) => {
        col.left = left;
        col.width = width;
      };
      const titleWidth = gutterTitles ? TITLE_GUTTER - 12 : base.width;
      setArea(base.left, titleWidth);
      const titleLines = headingLinesFor(section, titleWidth);
      setArea(contentLeft, contentWidth);
      const firstBlockLines = linesForBlock(section.blocks[0]!, section.alignment);

      let titlePage = col.pageIndex;
      let titleBottom = col.cursorY;
      if (gutterTitles) {
        // The title sits in the margin column beside the section's first lines.
        const height = Math.max(linesHeight(titleLines), linesHeight(firstBlockLines.slice(0, 3)));
        if (!ensureSpace(height + 6)) break;
        if (ruled(design.heading)) {
          ruleAcross(base.left, base.left + base.width, col.cursorY + 2);
          addGap(5);
        }
        const startY = col.cursorY;
        setArea(base.left, titleWidth);
        if (design.heading === 'box') {
          push({
            kind: 'rect',
            x: base.left,
            y: startY - linesHeight(titleLines) - 3,
            width: titleWidth,
            height: linesHeight(titleLines) + 4,
            color: col.tint,
          });
        }
        drawFlowLines(titleLines, false);
        if (design.heading === 'bar') {
          push({
            kind: 'rect',
            x: base.left,
            y: col.cursorY + 1,
            width: 3,
            height: Math.max(4, startY - col.cursorY - 2),
            color: col.accent,
          });
        }
        titlePage = col.pageIndex;
        titleBottom = col.cursorY;
        col.cursorY = startY;
        setArea(contentLeft, contentWidth);
      } else {
        setArea(base.left, base.width);
        if (!drawSectionHeading(titleLines, firstBlockLines)) break;
      }

      for (let index = 0; index < section.blocks.length; index += 1) {
        const block = section.blocks[index]!;
        const blockLines = index === 0 ? firstBlockLines : linesForBlock(block, section.alignment);
        const height = linesHeight(blockLines);
        if (
          design.continuedHeadings &&
          index > 0 &&
          col.cursorY - height < bottom &&
          height + headingLineHeight * 2 <= top - bottom
        ) {
          if (!advancePage()) break sectionLoop;
          const continued = { ...section, title: `${section.title} Continued` };
          if (!drawSectionHeading(headingLinesFor(continued, col.width), blockLines)) {
            break sectionLoop;
          }
        }
        const timeline = design.dates === 'timeline' && Boolean(block.dates);
        if (timeline && height <= top - bottom) ensureSpace(height);
        const startPage = col.pageIndex;
        const startY = col.cursorY;
        if (!drawFlowLines(blockLines)) break sectionLoop;
        const last = index === section.blocks.length - 1;
        if (!last) addGap(blockGap(block));
        if (timeline) {
          // The block was moved whole onto its page before it was drawn, so it
          // starts where it was measured.
          setArea(base.left, base.width);
          drawTimeline(startPage, startY, blockLines[0]?.size ?? bodySize);
          setArea(contentLeft, contentWidth);
        }
      }
      if (gutterTitles && col.pageIndex === titlePage) {
        col.cursorY = Math.min(col.cursorY, titleBottom);
      }
      setArea(base.left, base.width);
      addGap(sectionGap);
    }
  };

  const inSidebar = (section: SelectableResumeSection) =>
    Boolean(side) && design.sidebar.has(section.id);
  // The story first, so text extraction (and an ATS) reads it before the side panel.
  col = mainColumn;
  drawSections(content.sections.filter((section) => !inSidebar(section)));
  if (sideColumn) {
    col = sideColumn;
    drawSections(content.sections.filter(inSidebar));
  }
  col = mainColumn;

  // The side panel's fill, on every page so the column reads as one.
  if (side && design.colors.panel) {
    const fill = hexToRgb(design.colors.panel);
    const x = side === 'left' ? 0 : pageRight - SIDEBAR_WIDTH;
    const width = side === 'left' ? pageLeft + SIDEBAR_WIDTH : PAGE_WIDTH - x;
    const panelTop = Math.min(PAGE_HEIGHT, bodyTop + Math.min(10, sectionGap * 0.8));
    pages.forEach((_, index) => {
      backgrounds[index]!.push({
        kind: 'rect',
        x,
        y: 0,
        width,
        height: index === 0 ? panelTop : PAGE_HEIGHT,
        color: fill,
      });
    });
  }

  // Running name atop later pages and page numbers, where the template has them.
  const furniture = design.furnitureAlways || pages.length > 1;
  const runningName = design.runningHeader && furniture;
  const pageNumbers = design.pageNumbers && furniture;
  if (runningName || pageNumbers) {
    const size = Math.max(7.5, bodySize * 0.82);
    const muted = hexToRgb(design.colors.muted);
    const nameLine = linesFor(header.name, { size, lineHeight: size, color: muted })[0];
    pages.forEach((commands, index) => {
      if (runningName && index > 0 && nameLine?.text) {
        commands.unshift({
          kind: 'text',
          text: nameLine.text,
          x: side === 'left' ? mainColumn.left : pageLeft,
          y: PAGE_HEIGHT - Math.max(18, margin * 0.58),
          size,
          font: nameLine.font,
          color: muted,
        });
      }
      if (!pageNumbers) return;
      const label = String(index + 1);
      commands.push({
        kind: 'text',
        text: label,
        x: pageRight - fonts.regular.widthOfTextAtSize(label, size),
        y: Math.max(12, margin * 0.45),
        size,
        font: 'regular',
        color: muted,
      });
    });
  }

  pages.forEach((commands, index) => commands.unshift(...(backgrounds[index] ?? [])));
  return { pages, truncated: pageLimitReached };
}

export interface SelectableResumeDrawLayout {
  commands: DrawCommand[][];
  truncated: boolean;
  margin: number;
  pageWidth: number;
  fonts: EmbeddedFonts;
}

export interface SelectableResumePdfBuildResult {
  bytes: Uint8Array;
  truncated: boolean;
}

export function buildSelectableResumeDrawCommands(
  content: SelectableResumeContent,
  fonts: EmbeddedFonts,
): { pages: DrawCommand[][]; truncated: boolean } {
  return buildDrawCommands(content, fonts);
}

async function embedResumeFonts(
  pdf: PDFDocument,
  content: SelectableResumeContent,
): Promise<EmbeddedFonts> {
  const design = pdfDesignFor(content.theme);
  // Each standard face is embedded once, whichever roles share it.
  const embedded = new Map<StandardFonts, PDFFont>();
  const embed = async (name: StandardFonts) => {
    const font = embedded.get(name) ?? (await pdf.embedFont(name));
    embedded.set(name, font);
    return font;
  };
  const body = embeddedFontNames(design.bodyFamily);
  const fonts: EmbeddedFonts = {
    regular: await embed(body.regular),
    bold: await embed(body.bold),
    italic: await embed(body.italic),
  };
  // Headings in the display face (bold, or italic for editorial titles), the
  // name in its own weight.
  fonts.display = await embed(embeddedFontNames(design.displayFamily)[design.headingFace]);
  fonts.name = await embed(
    embeddedFontNames(design.nameFamily)[design.nameBold ? 'bold' : 'regular'],
  );
  if (contentRequiresUnicodeFont(content)) {
    const [{ default: unicodeFontkit }, unicodeFontBytes] = await Promise.all([
      import('@pdf-lib/fontkit'),
      loadUnicodeFontBytes(),
    ]);
    pdf.registerFontkit(unicodeFontkit);
    fonts.unicode = await pdf.embedFont(unicodeFontBytes, { subset: true });
  }
  return fonts;
}

export async function buildSelectableResumeDrawLayout(
  mapping: ResumeMapping,
): Promise<SelectableResumeDrawLayout> {
  const content = createSelectableResumeContent(mapping);
  const pdf = await PDFDocument.create();
  const fonts = await embedResumeFonts(pdf, content);
  const { pages, truncated } = buildDrawCommands(content, fonts);
  return {
    commands: pages,
    truncated,
    margin: marginPoints(content.theme),
    pageWidth: PAGE_WIDTH,
    fonts,
  };
}

export async function buildSelectableResumePdf(
  mapping: ResumeMapping,
): Promise<SelectableResumePdfBuildResult> {
  const content = createSelectableResumeContent(mapping);
  const pdf = await PDFDocument.create();
  const fonts = await embedResumeFonts(pdf, content);
  const { pages: commands, truncated } = buildDrawCommands(content, fonts);
  const creator = 'LinearBits Jobs';
  pdf.setTitle(`${content.header.name} Resume`);
  pdf.setAuthor(content.header.name);
  pdf.setCreator(creator);
  pdf.setProducer(creator);

  for (const pageCommands of commands) {
    const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    for (const command of pageCommands) {
      if (command.kind === 'text') {
        // Letter spacing is the text state's Tc; drawText keeps it inside its q…Q.
        if (command.tracking) page.pushOperators(setCharacterSpacing(command.tracking));
        page.drawText(command.text, {
          x: command.x,
          y: command.y,
          size: command.size,
          font: fontFor(fonts, command.font),
          color: command.color,
        });
        if (command.tracking) page.pushOperators(setCharacterSpacing(0));
      } else if (command.kind === 'rect') {
        page.drawRectangle({
          x: command.x,
          y: command.y,
          width: command.width,
          height: command.height,
          color: command.color,
        });
      } else if (command.kind === 'dot') {
        page.drawCircle({ x: command.x, y: command.y, size: command.radius, color: command.color });
      } else {
        page.drawLine({
          start: { x: command.startX, y: command.y },
          end: { x: command.endX, y: command.y },
          thickness: command.thickness,
          color: command.color,
          ...(command.dash ? { dashArray: command.dash } : {}),
        });
      }
    }
  }

  return { bytes: await pdf.save(), truncated };
}

export async function downloadSelectableResumePdf(
  mapping: ResumeMapping,
  fileBaseName: string,
): Promise<{ truncated: boolean }> {
  const { bytes, truncated } = await buildSelectableResumePdf(mapping);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const safeName =
    inlineText(fileBaseName, 120)
      .replace(/\.pdf$/i, '')
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .replace(/^_+|_+$/g, '') || 'resume';
  triggerDownload(new Blob([buffer], { type: 'application/pdf' }), `${safeName}.pdf`);
  return { truncated };
}
