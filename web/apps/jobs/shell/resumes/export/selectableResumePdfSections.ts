import type { ResumeTextAlignment } from '../data/resumesApi';
import { mixWithWhite, type TemplateHeading } from '../templates/templateCatalog';
import {
  containsNonWinAnsi,
  pdfSafeText,
  type SelectableResumeEntry,
  type SelectableResumeParagraph,
  type SelectableResumeSection,
} from './selectableResumePdfContent';
import {
  DATE_GUTTER,
  TITLE_GUTTER,
  hexToRgb,
  renderedSectionTitle,
  type FlowLine,
  type FontKey,
  type MeasuredRun,
  type TextRun,
} from './selectableResumePdfDesign';
import { hangingBulletLines, richFlowLines, spacerLine } from './selectableResumePdfText';
import {
  addGap,
  advancePage,
  drawFlowLines,
  ensureSpace,
  linesFor,
  linesHeight,
  measureInCtx,
  pushCommand,
  trackedLinesFor,
  xForLine,
  type PdfLayoutContext,
} from './selectableResumePdfCanvas';

function isRuledHeading(style: TemplateHeading): boolean {
  return style === 'rule' || style === 'double' || style === 'dashed';
}

function headingLinesFor(
  ctx: PdfLayoutContext,
  section: SelectableResumeSection,
  width: number,
): FlowLine[] {
  const { theme, design, headingSize, col } = ctx;
  const gutterTitles = design.layout === 'gutter';
  const title = renderedSectionTitle(theme, section.title);
  const style = design.heading;
  // A title word wider than its column (a long word in a margin column) sets
  // the title smaller rather than breaking mid-word.
  const room = width - (style === 'bar' ? 9 : style === 'box' ? 6 : 0);
  const widest = Math.max(
    0,
    ...title
      .split(/\s+/)
      .map((word) => measureInCtx(ctx, 'display', word, headingSize, design.headingTracking)),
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
  if (style !== 'numbered') return trackedLinesFor(ctx, title, options);
  const number = String(col.sections).padStart(2, '0');
  const lead = measureInCtx(ctx, 'display', number, headingSize) + headingSize * 0.7;
  const lines = trackedLinesFor(ctx, title, { ...options, alignment: 'left', inset: lead });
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
      width: lead + (first.width ?? measureInCtx(ctx, first.font, first.text, headingSize)),
    };
  }
  return lines;
}

function ruleAcross(ctx: PdfLayoutContext, left: number, right: number, y: number): void {
  const style = ctx.design.heading;
  if (style === 'double') {
    pushCommand(ctx, {
      kind: 'rule',
      startX: left,
      endX: right,
      y,
      thickness: 0.5,
      color: ctx.col.rule,
    });
    pushCommand(ctx, {
      kind: 'rule',
      startX: left,
      endX: right,
      y: y - 2,
      thickness: 0.5,
      color: ctx.col.rule,
    });
    return;
  }
  pushCommand(ctx, {
    kind: 'rule',
    startX: left,
    endX: right,
    y,
    thickness: 0.75,
    color: ctx.col.rule,
    ...(style === 'dashed' ? { dash: [2.5, 2] } : {}),
  });
}

function drawSectionHeading(
  ctx: PdfLayoutContext,
  lines: FlowLine[],
  firstBlockLines: FlowLine[],
): boolean {
  const { design, col, top, bottom } = ctx;
  const style = design.heading;
  const titleHeight = lines.reduce((sum, line) => sum + line.lineHeight, 0);
  const decoration = isRuledHeading(style) ? 7 : style === 'box' ? 7 : 3;
  const firstBlockHeight = firstBlockLines.reduce((sum, line) => sum + line.lineHeight, 0);
  const keepWithFirstBlock =
    titleHeight + decoration + firstBlockHeight <= top - bottom
      ? firstBlockHeight
      : (firstBlockLines[0]?.lineHeight ?? 0);
  if (!ensureSpace(ctx, titleHeight + decoration + keepWithFirstBlock)) return false;
  const before = col.cursorY;
  if (style === 'box') {
    pushCommand(ctx, {
      kind: 'rect',
      x: col.left,
      y: before - titleHeight - 3,
      width: col.width,
      height: titleHeight + 4,
      color: col.tint,
    });
    col.cursorY -= 1;
  }
  if (!drawFlowLines(ctx, lines, false)) return false;
  const after = col.cursorY;
  if (isRuledHeading(style)) {
    addGap(ctx, 1.5);
    if (ctx.pageLimitReached) return false;
    ruleAcross(ctx, col.left, col.left + col.width, col.cursorY);
    addGap(ctx, style === 'double' ? 5.5 : 3.5);
  } else if (style === 'bar') {
    pushCommand(ctx, {
      kind: 'rect',
      x: col.left,
      y: after + 1,
      width: 3,
      height: Math.max(4, before - after - 2),
      color: col.accent,
    });
    addGap(ctx, 3.5);
  } else if (style === 'ornament') {
    // Hairlines either side of the centred title.
    const first = lines[0];
    if (first) {
      const textLeft = xForLine(ctx, first);
      const textRight =
        textLeft +
        (first.width ?? measureInCtx(ctx, first.font, first.text, first.size, first.tracking));
      const y = before - first.size + first.size * 0.32;
      if (textLeft - 10 > col.left) {
        pushCommand(ctx, {
          kind: 'rule',
          startX: col.left,
          endX: textLeft - 8,
          y,
          thickness: 0.5,
          color: col.rule,
        });
      }
      if (textRight + 10 < col.left + col.width) {
        pushCommand(ctx, {
          kind: 'rule',
          startX: textRight + 8,
          endX: col.left + col.width,
          y,
          thickness: 0.5,
          color: col.rule,
        });
      }
    }
    addGap(ctx, 4);
  } else {
    addGap(ctx, style === 'box' ? 4 : design.continuedHeadings ? 4 : 3);
  }
  return !ctx.pageLimitReached;
}

function metaRun(ctx: PdfLayoutContext, text: string): MeasuredRun {
  const font: FontKey = containsNonWinAnsi(text) && ctx.fonts.unicode ? 'unicode' : ctx.metaFont;
  const safe = font === 'unicode' ? text : pdfSafeText(text);
  return { text: safe, font, width: measureInCtx(ctx, font, safe, ctx.metaSize) };
}

function runsOf(line: FlowLine): TextRun[] {
  return (
    line.runs ?? [
      { text: line.text, font: line.font, color: line.color, dx: 0, tracking: line.tracking },
    ]
  );
}

/** A meta-style run flush against the right edge of one of the lines. */
function withRight(ctx: PdfLayoutContext, lines: FlowLine[], index: number, run: MeasuredRun) {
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
        color: ctx.col.muted,
        dx: ctx.col.width - inset - run.width,
        size: ctx.metaSize,
      },
    ],
    width: ctx.col.width - inset,
  };
}

/** Dates in the column to the left of a line (gutter and timeline templates). */
function withGutterDates(ctx: PdfLayoutContext, lines: FlowLine[], index: number, dates: string) {
  const line = lines[index];
  if (!line) return;
  const room = DATE_GUTTER - (ctx.design.dates === 'timeline' ? 18 : 8);
  const whole = metaRun(ctx, dates);
  const parts =
    whole.width <= room || !dates.includes(' - ')
      ? [whole]
      : [
          metaRun(ctx, `${dates.split(' - ')[0]} -`),
          metaRun(ctx, dates.split(' - ').slice(1).join(' - ')),
        ];
  parts.forEach((part, offset) => {
    const at = index + offset;
    if (!lines[at])
      lines.push({
        ...spacerLine(ctx.metaLineHeight, ctx.col.muted),
        size: ctx.metaSize,
        inset: line.inset ?? 0,
      });
    const target = lines[at]!;
    const inset = target.inset ?? 0;
    const dx = ctx.design.dates === 'timeline' ? -inset + (DATE_GUTTER - 16 - part.width) : -inset;
    lines[at] = {
      ...target,
      runs: [
        { text: part.text, font: part.font, color: ctx.col.muted, dx, size: ctx.metaSize },
        ...(target.text || target.runs ? runsOf(target) : []),
      ],
      width: ctx.col.width - inset,
    };
  });
}

function linesForBlock(
  ctx: PdfLayoutContext,
  block: SelectableResumeEntry | SelectableResumeParagraph,
  section: SelectableResumeSection,
  dateColumn: boolean,
): FlowLine[] {
  const { col, bodySize, lineHeight, metaSize, metaLineHeight, metaFont, fonts } = ctx;
  const { alignment, bulletGlyph = ctx.bulletGlyph } = section;
  const serifBulletGap = Math.max(2, bodySize * 0.3);
  const inset = dateColumn ? DATE_GUTTER : 0;
  const muted = (text: string) =>
    linesFor(ctx, text, {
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
      : linesFor(ctx, text, { alignment, bullet: true, inset, glyph: bulletGlyph });
  // A narrow side panel has no room beside a line: dates and places go under it.
  const narrow = col.width < 220;
  const dates = block.dates && !dateColumn && !narrow ? metaRun(ctx, block.dates) : null;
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
        : linesFor(ctx, block.text, { alignment, width: room(dates), inset });
    if (dates) withRight(ctx, result, 0, dates);
    if (datesBelow) result.push(...muted(datesBelow));
    if (block.dates && dateColumn) withGutterDates(ctx, result, 0, block.dates);
    if (block.detail) result.push(...muted(block.detail));
    return result;
  }
  const result: FlowLine[] = [];
  const aside = block.aside && !narrow ? metaRun(ctx, block.aside) : null;
  let dateLine = -1;
  if (block.primary) {
    const titleRun = aside ?? (block.subtitle ? null : dates);
    const title = linesFor(ctx, block.primary, {
      size: bodySize * 1.02,
      font: 'bold',
      alignment,
      width: room(titleRun),
      inset,
    });
    if (titleRun) withRight(ctx, title, 0, titleRun);
    if (!block.subtitle) dateLine = 0;
    result.push(...title);
    if (narrow && block.aside) result.push(...muted(block.aside));
  }
  if (block.subtitle) {
    const subtitle = linesFor(ctx, block.subtitle, {
      font: 'italic',
      alignment,
      width: room(dates),
      inset,
    });
    if (dates) withRight(ctx, subtitle, 0, dates);
    dateLine = result.length;
    result.push(...subtitle);
  }
  if (datesBelow) result.push(...muted(datesBelow));
  if (block.dates && dateColumn) {
    if (dateLine < 0) dateLine = 0;
    if (block.meta) result.push(...muted(block.meta));
    withGutterDates(ctx, result, dateLine, block.dates);
  } else if (block.meta) {
    result.push(...muted(block.meta));
  }
  if (block.detail) result.push(...muted(block.detail));
  for (const text of block.bullets) {
    result.push(spacerLine(serifBulletGap, col.text), ...bullet(text));
  }
  return result;
}

function blockGap(
  bodySize: number,
  block: SelectableResumeEntry | SelectableResumeParagraph,
): number {
  return block.kind === 'entry' ? Math.max(4, bodySize * 0.52) : Math.max(2, bodySize * 0.24);
}

/** A timeline's line down the dates column and a stop at each dated entry. */
function drawTimeline(
  ctx: PdfLayoutContext,
  startPage: number,
  startY: number,
  firstSize: number,
): void {
  const { col, pages, design, bottom, top } = ctx;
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
}

export function drawSections(ctx: PdfLayoutContext, sections: SelectableResumeSection[]): void {
  const { design, bodySize, headingLineHeight, sectionGap, bottom, top } = ctx;
  const gutterTitles = design.layout === 'gutter';
  const dateColumn = design.dates === 'gutter' || design.dates === 'timeline';

  sectionLoop: for (const section of sections) {
    if (ctx.pageLimitReached) break;
    ctx.col.sections += 1;
    const base = { left: ctx.col.left, width: ctx.col.width };
    const contentLeft = gutterTitles ? base.left + TITLE_GUTTER : base.left;
    const contentWidth = gutterTitles ? base.width - TITLE_GUTTER : base.width;
    const setArea = (left: number, width: number) => {
      ctx.col.left = left;
      ctx.col.width = width;
    };
    const titleWidth = gutterTitles ? TITLE_GUTTER - 12 : base.width;
    setArea(base.left, titleWidth);
    const titleLines = headingLinesFor(ctx, section, titleWidth);
    setArea(contentLeft, contentWidth);
    const firstBlockLines = linesForBlock(ctx, section.blocks[0]!, section, dateColumn);

    let titlePage = ctx.col.pageIndex;
    let titleBottom = ctx.col.cursorY;
    if (gutterTitles) {
      // The title sits in the margin column beside the section's first lines.
      const height = Math.max(linesHeight(titleLines), linesHeight(firstBlockLines.slice(0, 3)));
      if (!ensureSpace(ctx, height + 6)) break;
      if (isRuledHeading(design.heading)) {
        ruleAcross(ctx, base.left, base.left + base.width, ctx.col.cursorY + 2);
        addGap(ctx, 5);
      }
      const startY = ctx.col.cursorY;
      setArea(base.left, titleWidth);
      if (design.heading === 'box') {
        pushCommand(ctx, {
          kind: 'rect',
          x: base.left,
          y: startY - linesHeight(titleLines) - 3,
          width: titleWidth,
          height: linesHeight(titleLines) + 4,
          color: ctx.col.tint,
        });
      }
      drawFlowLines(ctx, titleLines, false);
      if (design.heading === 'bar') {
        pushCommand(ctx, {
          kind: 'rect',
          x: base.left,
          y: ctx.col.cursorY + 1,
          width: 3,
          height: Math.max(4, startY - ctx.col.cursorY - 2),
          color: ctx.col.accent,
        });
      }
      titlePage = ctx.col.pageIndex;
      titleBottom = ctx.col.cursorY;
      ctx.col.cursorY = startY;
      setArea(contentLeft, contentWidth);
    } else {
      setArea(base.left, base.width);
      if (!drawSectionHeading(ctx, titleLines, firstBlockLines)) break;
    }

    for (let index = 0; index < section.blocks.length; index += 1) {
      const block = section.blocks[index]!;
      const blockLines =
        index === 0 ? firstBlockLines : linesForBlock(ctx, block, section, dateColumn);
      const height = linesHeight(blockLines);
      if (
        design.continuedHeadings &&
        index > 0 &&
        ctx.col.cursorY - height < bottom &&
        height + headingLineHeight * 2 <= top - bottom
      ) {
        if (!advancePage(ctx)) break sectionLoop;
        const continued = { ...section, title: `${section.title} Continued` };
        if (!drawSectionHeading(ctx, headingLinesFor(ctx, continued, ctx.col.width), blockLines)) {
          break sectionLoop;
        }
      }
      const timeline = design.dates === 'timeline' && Boolean(block.dates);
      if (timeline && height <= top - bottom) ensureSpace(ctx, height);
      const startPage = ctx.col.pageIndex;
      const startY = ctx.col.cursorY;
      if (!drawFlowLines(ctx, blockLines)) break sectionLoop;
      const last = index === section.blocks.length - 1;
      if (!last) addGap(ctx, blockGap(bodySize, block));
      if (timeline) {
        // The block was moved whole onto its page before it was drawn, so it
        // starts where it was measured.
        setArea(base.left, base.width);
        drawTimeline(ctx, startPage, startY, blockLines[0]?.size ?? bodySize);
        setArea(contentLeft, contentWidth);
      }
    }
    if (gutterTitles && ctx.col.pageIndex === titlePage) {
      ctx.col.cursorY = Math.min(ctx.col.cursorY, titleBottom);
    }
    setArea(base.left, base.width);
    addGap(ctx, sectionGap);
  }
}
