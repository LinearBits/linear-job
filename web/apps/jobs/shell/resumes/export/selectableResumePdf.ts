import cairoUrl from '@fontsource/cairo/files/cairo-arabic-400-normal.woff?url';
// Fontkit's WOFF2 subset can keep Unicode mappings while dropping the glyph outlines.
import unifontUrl from '@fontsource/unifont/files/unifont-latin-400-normal.woff?url';
import {
  PDFDocument,
  StandardFonts,
  setCharacterSpacing,
  pushGraphicsState,
  popGraphicsState,
  scale,
  translate,
  type PDFPage,
  type PDFFont,
} from 'pdf-lib';
import type { ResumeMapping } from '../data/resumesApi';
import {
  PAGE_HEIGHT,
  PAGE_WIDTH,
  createSelectableResumeContent,
  inlineText,
  marginPoints,
  resolveSelectableResumePdfTheme,
  type SelectableResumeContent,
  type SelectableResumePdfTheme,
  type SelectableResumeSection,
} from './selectableResumePdfContent';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';
import {
  COLUMN_GAP,
  PANEL_PADDING,
  SIDEBAR_WIDTH,
  contentRequiresUnicodeFont,
  embeddedFontNames,
  fontFor,
  hexToRgb,
  pdfDesignFor,
  type DrawCommand,
  type EmbeddedFonts,
  type TextCommand,
} from './selectableResumePdfDesign';
import {
  createColumn,
  createPdfLayoutContext,
  drawHeader,
  linesFor,
} from './selectableResumePdfCanvas';
import { drawSections } from './selectableResumePdfSections';
import { buildBidiVisualRuns } from './selectableResumePdfBidi';

export {
  createSelectableResumeContent,
  resolveSelectableResumePdfTheme,
  type SelectableResumeContent,
  type SelectableResumePdfTheme,
};

// Fontkit inflates the entire WOFF glyph table for each distinct character.
// Store that table uncompressed once, leaving the other font tables untouched.
async function expandUnifontOutlines(buffer: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(buffer);
  if (typeof DecompressionStream === 'undefined') return bytes;
  const source = new DataView(buffer);
  const entries = Array.from({ length: source.getUint16(12) }, (_, index) => 44 + index * 20);
  const glyf = entries.find((entry) => source.getUint32(entry) === 0x676c7966); // 'glyf'
  if (glyf === undefined) return bytes;
  const start = source.getUint32(glyf + 4);
  const compressed = source.getUint32(glyf + 8);
  const length = source.getUint32(glyf + 12);
  if (compressed === length) return bytes;

  const stream = new Blob([bytes.subarray(start, start + compressed)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'));
  const outlines = await new Response(stream).arrayBuffer();
  if (outlines.byteLength !== length) throw new Error('Invalid Unicode PDF font outlines');

  const padded = (size: number) => Math.ceil(size / 4) * 4;
  const delta = padded(length) - padded(compressed);
  const result = new Uint8Array(bytes.length + delta);
  result.set(bytes.subarray(0, start));
  result.set(new Uint8Array(outlines), start);
  result.set(bytes.subarray(start + padded(compressed)), start + padded(length));

  const header = new DataView(result.buffer);
  header.setUint32(8, result.byteLength);
  header.setUint32(glyf + 8, length);
  // The WOFF metadata, private data and table offsets are absolute.
  for (const field of [24, 36, ...entries.map((entry) => entry + 4)]) {
    const offset = source.getUint32(field);
    if (offset > start) header.setUint32(field, offset + delta);
  }
  return result;
}

async function loadUnicodeFontBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Unable to load the Unicode PDF font (${response.status})`);
  }
  const data = await response.arrayBuffer();
  return url === unifontUrl ? expandUnifontOutlines(data) : new Uint8Array(data);
}

function buildDrawCommands(
  content: SelectableResumeContent,
  fonts: EmbeddedFonts,
): { pages: DrawCommand[][]; truncated: boolean } {
  const ctx = createPdfLayoutContext(content, fonts);
  const { design, margin, pageLeft, pageRight, fullWidth, bodySize, sectionGap } = ctx;
  const bodyTop = drawHeader(ctx, content.header);

  // ── columns ───────────────────────────────────────────────────────────
  const side =
    design.layout === 'sidebar-left' ? 'left' : design.layout === 'sidebar-right' ? 'right' : null;
  const mainColumn = side
    ? createColumn(
        ctx,
        side === 'left' ? pageLeft + SIDEBAR_WIDTH + COLUMN_GAP : pageLeft,
        fullWidth - SIDEBAR_WIDTH - COLUMN_GAP,
        ctx.mainColors,
      )
    : createColumn(ctx, pageLeft, fullWidth, ctx.mainColors);
  mainColumn.cursorY = bodyTop;
  const panelInset = design.colors.panel ? PANEL_PADDING : 0;
  const sideColumn = side
    ? createColumn(
        ctx,
        side === 'left' ? pageLeft : pageRight - SIDEBAR_WIDTH + panelInset,
        SIDEBAR_WIDTH - panelInset,
        ctx.panelColors,
      )
    : null;
  if (sideColumn) sideColumn.cursorY = bodyTop;

  const inSidebar = (section: SelectableResumeSection) =>
    Boolean(side) && design.sidebar.has(section.id);
  // The story first, so text extraction (and an ATS) reads it before the side panel.
  ctx.col = mainColumn;
  drawSections(
    ctx,
    content.sections.filter((section) => !inSidebar(section)),
  );
  if (sideColumn) {
    ctx.col = sideColumn;
    drawSections(ctx, content.sections.filter(inSidebar));
  }
  ctx.col = mainColumn;

  // The side panel's fill, on every page so the column reads as one.
  if (side && design.colors.panel) {
    const fill = hexToRgb(design.colors.panel);
    const x = side === 'left' ? 0 : pageRight - SIDEBAR_WIDTH;
    const width = side === 'left' ? pageLeft + SIDEBAR_WIDTH : PAGE_WIDTH - x;
    const panelTop = Math.min(PAGE_HEIGHT, bodyTop + Math.min(10, sectionGap * 0.8));
    ctx.pages.forEach((_, index) => {
      ctx.backgrounds[index]!.push({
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
  const furniture = design.furnitureAlways || ctx.pages.length > 1;
  const runningName = design.runningHeader && furniture;
  const pageNumbers = design.pageNumbers && furniture;
  if (runningName || pageNumbers) {
    const size = Math.max(7.5, bodySize * 0.82);
    const muted = hexToRgb(design.colors.muted);
    const nameLine = linesFor(ctx, content.header.name, {
      size,
      lineHeight: size,
      color: muted,
    })[0];
    ctx.pages.forEach((commands, index) => {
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

  ctx.pages.forEach((commands, index) => commands.unshift(...(ctx.backgrounds[index] ?? [])));
  return { pages: ctx.pages, truncated: ctx.pageLimitReached };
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
      loadUnicodeFontBytes(unifontUrl),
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

const ARABIC_RUN =
  /(\p{Script=Arabic}(?:[\p{Script=Arabic}\p{M}\u200c\u200d]| +(?=\p{Script=Arabic}))*)/u;

function drawResumeText(page: PDFPage, command: TextCommand, font: PDFFont, arabic?: PDFFont) {
  const { text, size, color, x, y } = command;
  if (!arabic || !ARABIC_RUN.test(text)) {
    if (command.tracking) page.pushOperators(setCharacterSpacing(command.tracking));
    page.drawText(text, { x, y, size, font, color });
    return;
  }

  const runs = buildBidiVisualRuns(text).map((part) => {
    const face = part.useArabicFont ? arabic : font;
    return {
      text: part.text,
      font: face,
      width: part.text ? face.widthOfTextAtSize(part.text, size) : 0,
    };
  });
  const width = runs.reduce((sum, run) => sum + run.width, 0);
  const available = font.widthOfTextAtSize(text, size);
  const ratio = width > available && available > 0 ? available / width : 1;
  page.pushOperators(pushGraphicsState(), translate(x, y), scale(ratio, 1), setCharacterSpacing(0));
  let offset = 0;
  for (const run of runs) {
    if (run.text) page.drawText(run.text, { x: offset, y: 0, size, font: run.font, color });
    offset += run.width;
  }
  page.pushOperators(popGraphicsState());
}

export async function buildSelectableResumePdf(
  mapping: ResumeMapping,
): Promise<SelectableResumePdfBuildResult> {
  const content = createSelectableResumeContent(mapping);
  const pdf = await PDFDocument.create();
  const fonts = await embedResumeFonts(pdf, content);
  const { pages: commands, truncated } = buildDrawCommands(content, fonts);
  const needsArabic = commands.some((page) =>
    page.some((command) => command.kind === 'text' && ARABIC_RUN.test(command.text)),
  );
  const arabic = needsArabic
    ? await pdf.embedFont(await loadUnicodeFontBytes(cairoUrl), { subset: true })
    : undefined;
  const creator = 'LinearBits Jobs';
  pdf.setTitle(`${content.header.name} Resume`);
  pdf.setAuthor(content.header.name);
  pdf.setCreator(creator);
  pdf.setProducer(creator);

  for (const pageCommands of commands) {
    const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    for (const command of pageCommands) {
      if (command.kind === 'text') {
        drawResumeText(page, command, fontFor(fonts, command.font), arabic);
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
