import { StandardFonts, rgb, type PDFFont, type RGB } from 'pdf-lib';
import type { ResumeFontFamily, ResumeSectionId, ResumeTextAlignment } from '../data/resumesApi';
import {
  catalogTemplate,
  resolveTemplateDesign,
  type ResolvedTemplateDesign,
  type TemplateDates,
  type TemplateHeader,
  type TemplateHeading,
  type TemplateLayout,
} from '../templates/templateCatalog';
import {
  LINE_HEIGHT_MULTIPLIERS,
  containsNonWinAnsi,
  marginPoints,
  winAnsiGlyph,
  type SelectableResumeContent,
  type SelectableResumePdfTheme,
} from './selectableResumePdfContent';

export type FontRole = 'regular' | 'bold' | 'italic' | 'display' | 'name';
export type FontKey = FontRole | 'unicode';

export interface EmbeddedFonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  /** Name and section-title face (Classic Serif's Times Bold); falls back to bold. */
  display?: PDFFont;
  /** "Your original"'s name face, when the file set its name apart; falls back to display. */
  name?: PDFFont;
  unicode?: PDFFont;
}

export interface TextRun {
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

export interface TextCommand {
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

export interface RuleCommand {
  kind: 'rule';
  startX: number;
  endX: number;
  y: number;
  thickness: number;
  color: RGB;
  dash?: number[] | undefined;
}

/** A filled box: a side panel, a header band, a tinted heading, an accent bar. */
export interface RectCommand {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  color: RGB;
}

/** A timeline stop. */
export interface DotCommand {
  kind: 'dot';
  x: number;
  y: number;
  radius: number;
  color: RGB;
}

export type DrawCommand = TextCommand | RuleCommand | RectCommand | DotCommand;

export interface FlowLine {
  text: string;
  squareBullet?: boolean;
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

/** One template's drawing parameters: a catalog design, or "Your original". */
export interface PdfDesign {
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

/** Side panel column, the gap beside it, and the inner padding of a filled panel. */
export const SIDEBAR_WIDTH = 2.3 * 72;
export const COLUMN_GAP = 18;
export const PANEL_PADDING = 12;
/** Section titles in the margin column (gutter layouts) and the dates column. */
export const TITLE_GUTTER = 1.35 * 72;
export const DATE_GUTTER = 1.1 * 72;

export interface ColumnColors {
  text: RGB;
  muted: RGB;
  heading: RGB;
  name: RGB;
  rule: RGB;
  accent: RGB;
  /** Tinted heading boxes. */
  tint: RGB;
}

export interface Column extends ColumnColors {
  left: number;
  width: number;
  pageIndex: number;
  cursorY: number;
  /** Sections drawn so far (numbered headings). */
  sections: number;
}

export interface MeasuredRun {
  text: string;
  font: FontKey;
  width: number;
}

export function hexToRgb(value: string): RGB {
  const parsed = Number.parseInt(value.slice(1), 16);
  return rgb(((parsed >> 16) & 255) / 255, ((parsed >> 8) & 255) / 255, (parsed & 255) / 255);
}

export function fontFor(fonts: EmbeddedFonts, key: FontKey): PDFFont {
  if (key === 'unicode') return fonts.unicode ?? fonts.regular;
  if (key === 'display') return fonts.display ?? fonts.bold;
  if (key === 'name') return fonts.name ?? fonts.display ?? fonts.bold;
  return fonts[key];
}

export function embeddedFontNames(family: ResumeFontFamily): {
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
export function renderedSectionTitle(theme: SelectableResumePdfTheme, title: string): string {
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

export function contentRequiresUnicodeFont(content: SelectableResumeContent): boolean {
  return containsNonWinAnsi(
    JSON.stringify({
      header: content.header,
      // Markers are drawn separately, including the square which is a vector.
      sections: content.sections.map((section) => section.blocks),
      renderedSectionTitles: content.sections.map((section) =>
        renderedSectionTitle(content.theme, section.title),
      ),
    }),
  );
}

export function pdfDesignFor(theme: SelectableResumePdfTheme): PdfDesign {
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
