import type { RGB } from 'pdf-lib';
import type { ResumeTextAlignment } from '../data/resumesApi';
import { mixWithWhite } from '../templates/templateCatalog';
import {
  MAX_PAGES,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  SECTION_GAPS,
  type SelectableResumeContent,
  type SelectableResumePdfTheme,
} from './selectableResumePdfContent';
import {
  hexToRgb,
  pdfDesignFor,
  type Column,
  type ColumnColors,
  type DrawCommand,
  type EmbeddedFonts,
  type FlowLine,
  type FontKey,
  type FontRole,
  type PdfDesign,
  type RectCommand,
} from './selectableResumePdfDesign';
import { measurePdfText, trackedFlowLines, wrappedFlowLines } from './selectableResumePdfText';

export interface PdfLayoutContext {
  theme: SelectableResumePdfTheme;
  design: PdfDesign;
  fonts: EmbeddedFonts;
  margin: number;
  pageLeft: number;
  pageRight: number;
  fullWidth: number;
  bottom: number;
  top: number;
  bodySize: number;
  lineHeight: number;
  metaSize: number;
  metaLineHeight: number;
  headingSize: number;
  headingLineHeight: number;
  sectionGap: number;
  metaFont: FontRole;
  bulletGlyph: string;
  accent: RGB;
  mainColors: ColumnColors;
  panelColors: ColumnColors;
  pages: DrawCommand[][];
  /** Fills painted under everything else on their page (panels, the header band). */
  backgrounds: RectCommand[][];
  pageLimitReached: boolean;
  col: Column;
}

export function createColumn(
  ctx: Pick<PdfLayoutContext, 'top'>,
  left: number,
  width: number,
  colors: ColumnColors,
): Column {
  return {
    ...colors,
    left,
    width,
    pageIndex: 0,
    cursorY: ctx.top,
    sections: 0,
  };
}

export function createPdfLayoutContext(
  content: SelectableResumeContent,
  fonts: EmbeddedFonts,
): PdfLayoutContext {
  const { theme } = content;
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

  return {
    theme,
    design,
    fonts,
    margin,
    pageLeft,
    pageRight,
    fullWidth,
    bottom,
    top,
    bodySize,
    lineHeight,
    metaSize,
    metaLineHeight,
    headingSize,
    headingLineHeight,
    sectionGap,
    metaFont,
    bulletGlyph,
    accent,
    mainColors,
    panelColors,
    pages: [[]],
    backgrounds: [[]],
    pageLimitReached: false,
    col: createColumn({ top }, pageLeft, fullWidth, mainColors),
  };
}

export function advancePage(ctx: PdfLayoutContext): boolean {
  if (ctx.col.pageIndex + 1 >= ctx.pages.length) {
    if (ctx.pages.length >= MAX_PAGES) {
      ctx.pageLimitReached = true;
      return false;
    }
    ctx.pages.push([]);
    ctx.backgrounds.push([]);
  }
  ctx.col.pageIndex += 1;
  ctx.col.cursorY = ctx.top;
  return true;
}

export function ensureSpace(ctx: PdfLayoutContext, height: number): boolean {
  if (ctx.pageLimitReached) return false;
  return ctx.col.cursorY - height >= ctx.bottom || advancePage(ctx);
}

export function addGap(ctx: PdfLayoutContext, height: number): void {
  if (ctx.pageLimitReached) return;
  ctx.col.cursorY = Math.max(ctx.bottom, ctx.col.cursorY - height);
}

export function pushCommand(ctx: PdfLayoutContext, command: DrawCommand): void {
  ctx.pages[ctx.col.pageIndex]!.push(command);
}

export function measureInCtx(
  ctx: PdfLayoutContext,
  font: FontKey,
  text: string,
  size: number,
  tracking = 0,
): number {
  return measurePdfText(ctx.fonts, font, text, size, tracking);
}

export function xForLine(ctx: PdfLayoutContext, line: FlowLine): number {
  const inset = line.inset ?? 0;
  const boxLeft = ctx.col.left + inset;
  const boxWidth = ctx.col.width - inset;
  const measured = line.width ?? measureInCtx(ctx, line.font, line.text, line.size, line.tracking);
  if (line.alignment === 'center') return boxLeft + Math.max(0, (boxWidth - measured) / 2);
  if (line.alignment === 'right') return boxLeft + Math.max(0, boxWidth - measured);
  return boxLeft;
}

export function drawFlowLines(
  ctx: PdfLayoutContext,
  lines: FlowLine[],
  keepTogether = true,
): boolean {
  const totalHeight = lines.reduce((sum, line) => sum + line.lineHeight, 0);
  const maximumPageContent = ctx.top - ctx.bottom;
  if (keepTogether && totalHeight <= maximumPageContent && !ensureSpace(ctx, totalHeight)) {
    return false;
  }
  for (const line of lines) {
    if (!ensureSpace(ctx, line.lineHeight)) return false;
    ctx.col.cursorY -= line.size;
    const x = xForLine(ctx, line);
    if (line.squareBullet) {
      const size = line.size * 0.4;
      pushCommand(ctx, {
        kind: 'rect',
        x,
        y: ctx.col.cursorY + line.size * 0.15,
        width: size,
        height: size,
        color: line.color,
      });
    }
    if (line.runs) {
      for (const run of line.runs) {
        pushCommand(ctx, {
          kind: 'text',
          text: run.text,
          x: x + run.dx,
          y: ctx.col.cursorY,
          size: run.size ?? line.size,
          font: run.font,
          color: run.color,
          tracking: run.tracking ?? line.tracking,
        });
      }
    } else if (line.text) {
      pushCommand(ctx, {
        kind: 'text',
        text: line.text,
        x,
        y: ctx.col.cursorY,
        size: line.size,
        font: line.font,
        color: line.color,
        tracking: line.tracking,
      });
    }
    ctx.col.cursorY -= Math.max(0, line.lineHeight - line.size);
  }
  return true;
}

export function linesFor(
  ctx: PdfLayoutContext,
  text: string,
  options: {
    size?: number;
    lineHeight?: number;
    font?: FontRole;
    color?: RGB;
    alignment?: ResumeTextAlignment;
    inset?: number | undefined;
    bullet?: boolean | undefined;
    glyph?: string | undefined;
    width?: number | undefined;
  } = {},
): FlowLine[] {
  return wrappedFlowLines(
    text,
    {
      width: options.width ?? ctx.col.width,
      size: options.size ?? ctx.bodySize,
      lineHeight: options.lineHeight ?? ctx.lineHeight,
      font: options.font ?? 'regular',
      color: options.color ?? ctx.col.text,
      alignment: options.alignment ?? 'left',
      inset: options.inset,
      bullet: options.bullet,
      glyph: options.glyph ?? ctx.bulletGlyph,
    },
    ctx.fonts,
  );
}

export function trackedLinesFor(
  ctx: PdfLayoutContext,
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
): FlowLine[] {
  return trackedFlowLines(
    text,
    {
      ...options,
      width: options.width ?? ctx.col.width,
    },
    ctx.fonts,
  );
}

export function linesHeight(lines: FlowLine[]): number {
  return lines.reduce((sum, line) => sum + line.lineHeight, 0);
}

export function drawHeader(
  ctx: PdfLayoutContext,
  header: SelectableResumeContent['header'],
): number {
  const { design, bodySize, lineHeight, metaSize, margin, fullWidth, top, sectionGap, accent } =
    ctx;
  const headerAlign: ResumeTextAlignment = design.header === 'split' ? 'left' : design.headerAlign;
  const drawHeaderLines = (
    colors: { name: RGB; text: RGB; contact: RGB },
    width: number,
    withContact: boolean,
  ) => {
    drawFlowLines(
      ctx,
      trackedLinesFor(ctx, header.name, {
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
      addGap(ctx, 2);
      drawFlowLines(
        ctx,
        linesFor(ctx, header.headline, {
          size: bodySize * 1.05,
          font: 'bold',
          color: colors.text,
          alignment: headerAlign,
          width,
        }),
      );
    }
    if (header.tagline) {
      addGap(ctx, 2);
      drawFlowLines(
        ctx,
        linesFor(ctx, header.tagline, { color: colors.text, alignment: headerAlign, width }),
      );
    }
    if (withContact && header.contact) {
      addGap(ctx, 4);
      drawFlowLines(
        ctx,
        linesFor(ctx, header.contact, {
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
        ctx,
        linesFor(ctx, header.links, {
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
    ctx.col.cursorY = PAGE_HEIGHT - pad;
    const white = hexToRgb('#ffffff');
    drawHeaderLines(
      { name: white, text: white, contact: hexToRgb(mixWithWhite(design.colors.accent, 0.18)) },
      fullWidth,
      true,
    );
    const bandBottom = ctx.col.cursorY - pad * 0.7;
    ctx.backgrounds[0]!.push({
      kind: 'rect',
      x: 0,
      y: bandBottom,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT - bandBottom,
      color: accent,
    });
    ctx.col.cursorY = Math.min(top, bandBottom - sectionGap);
  } else if (design.header === 'split') {
    // Name, headline and tagline on the left; contact stacked against the right margin.
    const startY = ctx.col.cursorY;
    const leftShare = 0.6;
    drawHeaderLines(
      { name: ctx.col.name, text: ctx.col.text, contact: ctx.col.text },
      fullWidth * leftShare,
      false,
    );
    const leftBottom = ctx.col.cursorY;
    ctx.col.cursorY = startY;
    const items = header.contactItems?.length
      ? header.contactItems
      : header.contact
        ? [header.contact]
        : [];
    for (const item of items) {
      drawFlowLines(
        ctx,
        linesFor(ctx, item, {
          size: metaSize,
          lineHeight: metaSize * 1.38,
          color: ctx.col.text,
          alignment: 'right',
          inset: fullWidth * leftShare + 12,
        }),
      );
    }
    ctx.col.cursorY = Math.min(leftBottom, ctx.col.cursorY);
    addGap(ctx, sectionGap);
  } else {
    drawHeaderLines(
      { name: ctx.col.name, text: ctx.col.text, contact: ctx.col.text },
      fullWidth,
      true,
    );
    addGap(ctx, sectionGap);
  }
  return ctx.col.cursorY;
}
