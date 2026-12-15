import type { ExpandedResumeTemplate, ResumeWidgetId } from '../templates/types';
import { parseHex, softTint, visibleWidgets } from './exportShared';

const SIDEBAR_WIDGET_IDS = new Set<ResumeWidgetId>([
  'contact',
  'skills',
  'education',
  'certifications',
  'languages',
]);

export async function toPdf(document: ExpandedResumeTemplate): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageHeight = pdf.internal.pageSize.getHeight();
  const pageWidth = pdf.internal.pageSize.getWidth();
  const theme = document.template.theme;
  const layout = document.template.layout;
  const isSidebar = layout === 'sidebar';
  const margin = isSidebar ? 36 : 48;
  const gutter = 22;
  const leftColWidth = isSidebar ? pageWidth * 0.3 : 0;
  const contentLeft = isSidebar ? margin + leftColWidth + gutter : margin;
  const contentWidth = pageWidth - contentLeft - margin;
  const leftWidth = leftColWidth;
  const accent = parseHex(theme.accent);
  const ink = parseHex(theme.ink);
  const muted = parseHex(theme.muted);
  const paper = parseHex(theme.paper);
  const sidebarTint = parseHex(`#${softTint(theme.accent, 0.9)}`);
  const chipFill = parseHex(`#${softTint(theme.accent, 0.84)}`);

  const paintPageBackground = () => {
    pdf.setFillColor(paper[0], paper[1], paper[2]);
    pdf.rect(0, 0, pageWidth, pageHeight, 'F');
    if (isSidebar) {
      pdf.setFillColor(sidebarTint[0], sidebarTint[1], sidebarTint[2]);
      pdf.rect(0, 0, margin + leftColWidth + gutter / 2, pageHeight, 'F');
    }
  };

  paintPageBackground();

  let yMain = 52;
  let ySide = 52;
  const densityPad = theme.density === 'compact' ? 12 : theme.density === 'airy' ? 18 : 15;

  const ensureSpace = (needed: number, column: 'main' | 'side') => {
    const y = column === 'side' ? ySide : yMain;
    if (y + needed <= pageHeight - margin) return;
    pdf.addPage();
    paintPageBackground();
    yMain = 52;
    ySide = 52;
  };

  const writeWrapped = (
    text: string,
    x: number,
    width: number,
    size: number,
    color: [number, number, number],
    spacing: number,
    column: 'main' | 'side',
    options?: { bold?: boolean; align?: 'left' | 'center' | 'right' },
  ) => {
    pdf.setFont('helvetica', options?.bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    pdf.setTextColor(color[0], color[1], color[2]);
    const lines = pdf.splitTextToSize(text, width) as string[];
    for (const line of lines) {
      ensureSpace(spacing, column);
      const y = column === 'side' ? ySide : yMain;
      const align = options?.align ?? 'left';
      if (align === 'center') {
        pdf.text(line, x + width / 2, y, { align: 'center' });
      } else if (align === 'right') {
        pdf.text(line, x + width, y, { align: 'right' });
      } else {
        pdf.text(line, x, y);
      }
      if (column === 'side') ySide += spacing;
      else yMain += spacing;
    }
  };

  const headerAlign = layout === 'centered' ? ('center' as const) : ('left' as const);
  const headerX = isSidebar ? contentLeft : margin;
  const headerWidth = isSidebar ? contentWidth : pageWidth - margin * 2;

  writeWrapped(
    document.resume.name || 'Candidate',
    headerX,
    headerWidth,
    theme.density === 'compact' ? 22 : 26,
    ink,
    28,
    'main',
    {
      bold: true,
      align: headerAlign,
    },
  );
  if (document.resume.headline) {
    writeWrapped(document.resume.headline, headerX, headerWidth, 11, muted, 16, 'main', {
      align: headerAlign,
    });
  }
  if (document.resume.location && layout !== 'centered') {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    pdf.setTextColor(muted[0], muted[1], muted[2]);
    pdf.text(document.resume.location, pageWidth - margin, 52, {
      align: 'right',
    });
  } else if (document.resume.location) {
    writeWrapped(document.resume.location, headerX, headerWidth, 10, muted, 14, 'main', {
      align: 'center',
    });
  }

  ensureSpace(18, 'main');
  const ruleY = yMain + 4;
  pdf.setFillColor(accent[0], accent[1], accent[2]);
  if (layout === 'stacked' || layout === 'centered') {
    pdf.rect(headerX, ruleY, headerWidth, 1.2, 'F');
    if (layout === 'centered') {
      pdf.setFillColor(chipFill[0], chipFill[1], chipFill[2]);
      pdf.rect(headerX, ruleY + 3, headerWidth, 2.5, 'F');
    }
  } else {
    pdf.rect(headerX, ruleY, headerWidth, 3, 'F');
  }
  yMain = ruleY + 18;
  if (isSidebar) ySide = yMain;

  const drawSectionTitle = (label: string, x: number, width: number, column: 'main' | 'side') => {
    ensureSpace(22, column);
    const y = column === 'side' ? ySide : yMain;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(accent[0], accent[1], accent[2]);
    const title =
      layout === 'centered' && column === 'main' ? label.toUpperCase() : label.toUpperCase();
    if (layout === 'centered' && column === 'main') {
      pdf.text(title, x + width, y, { align: 'right' });
    } else if (layout === 'split' && column === 'main') {
      pdf.text(title, x, y);
    } else {
      pdf.text(title, x, y);
      pdf.setDrawColor(accent[0], accent[1], accent[2]);
      pdf.setLineWidth(0.7);
      pdf.line(x, y + 4, x + width, y + 4);
    }
    if (column === 'side') ySide = y + 14;
    else yMain = y + (layout === 'split' ? 0 : 14);
  };

  for (const widget of visibleWidgets(document)) {
    const column: 'main' | 'side' =
      isSidebar && SIDEBAR_WIDGET_IDS.has(widget.id) ? 'side' : 'main';
    const x = column === 'side' ? margin : contentLeft;
    const width = column === 'side' ? leftWidth : contentWidth;
    const labelWidth = layout === 'split' && column === 'main' ? 88 : 0;
    const bodyX = x + labelWidth;
    const bodyWidth = width - labelWidth;

    if (layout === 'split' && column === 'main') {
      ensureSpace(densityPad + 12, 'main');
      drawSectionTitle(widget.label, x, labelWidth - 8, 'main');
      const titleTop = yMain;
      yMain = Math.max(yMain, titleTop);
    } else {
      yMain += column === 'main' ? 4 : 0;
      ySide += column === 'side' ? 4 : 0;
      drawSectionTitle(widget.label, x, width, column);
    }

    for (const block of widget.blocks) {
      if (block.kind === 'paragraph') {
        writeWrapped(block.text, bodyX, bodyWidth, 10, ink, 13, column);
      } else if (block.kind === 'list') {
        if (widget.id === 'skills') {
          let chipX = bodyX;
          let chipY = column === 'side' ? ySide : yMain;
          const chipH = 16;
          pdf.setFont('helvetica', 'normal');
          pdf.setFontSize(8.5);
          for (const item of block.items) {
            const chipW = Math.min(bodyWidth, pdf.getTextWidth(item) + 14);
            if (chipX + chipW > bodyX + bodyWidth) {
              chipX = bodyX;
              chipY += chipH + 5;
            }
            if (column === 'side') ySide = chipY;
            else yMain = chipY;
            ensureSpace(chipH + 6, column);
            chipY = column === 'side' ? ySide : yMain;
            pdf.setFillColor(chipFill[0], chipFill[1], chipFill[2]);
            pdf.roundedRect(chipX, chipY - 10, chipW, chipH, 3, 3, 'F');
            pdf.setTextColor(ink[0], ink[1], ink[2]);
            pdf.text(item, chipX + 7, chipY + 1);
            chipX += chipW + 5;
          }
          const nextY = chipY + chipH;
          if (column === 'side') ySide = nextY;
          else yMain = nextY;
        } else {
          const joined =
            widget.id === 'contact' || widget.id === 'languages' ? block.items.join(' · ') : null;
          if (joined) {
            writeWrapped(joined, bodyX, bodyWidth, 10, ink, 13, column);
          } else {
            for (const item of block.items) {
              writeWrapped(`• ${item}`, bodyX, bodyWidth, 10, ink, 13, column);
            }
          }
        }
      } else {
        for (const entry of block.entries) {
          ensureSpace(28, column);
          writeWrapped(entry.title, bodyX, bodyWidth * 0.68, 11, ink, 14, column, {
            bold: true,
          });
          if (entry.meta) {
            const metaY = (column === 'side' ? ySide : yMain) - 14;
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(9);
            pdf.setTextColor(muted[0], muted[1], muted[2]);
            pdf.text(entry.meta, bodyX + bodyWidth, metaY, { align: 'right' });
          }
          if (entry.subtitle) {
            writeWrapped(entry.subtitle, bodyX, bodyWidth, 9.5, muted, 13, column);
          }
          for (const detail of entry.details) {
            writeWrapped(`• ${detail}`, bodyX, bodyWidth, 10, ink, 13, column);
          }
          if (column === 'side') ySide += 4;
          else yMain += 4;
        }
      }
    }

    if (layout === 'split' && column === 'main') {
      yMain += densityPad;
    }
  }

  return pdf.output('blob');
}
