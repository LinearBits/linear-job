import type { CSSProperties } from 'react';
import { tidyResumeText } from '@/platform/api/resumesApi';
import type { ResumeMapping } from './data/resumesApi';
import type { ResumeTemplateEditor } from './customize/editorModel';
import { clampResumeFontScale } from './customize/resumeCanvasConfig';
import type { TemplatePageLook } from './templates/templateLook';

export interface IndexedResumeEntry<T> {
  item: T;
  index: number;
}

export function hasResumeText(value: string | null | undefined): boolean {
  return tidyResumeText(value) !== '';
}

/**
 * The canvas edits by index, so it sees every entry (blank ones included);
 * a read-only render drops what would print as nothing.
 */
export function visibleResumeEntries<T>(
  items: readonly T[],
  editor: ResumeTemplateEditor | undefined,
  hasContent: (item: T) => boolean,
): IndexedResumeEntry<T>[] {
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => Boolean(editor) || hasContent(item));
}

export function buildResumeTemplateRootStyle(
  presentation: ResumeMapping['presentation'],
  look: TemplatePageLook,
): CSSProperties {
  const accentColor = /^#[0-9a-f]{6}$/i.test(presentation?.accentColor ?? '')
    ? presentation?.accentColor
    : undefined;
  const textColor = /^#[0-9a-f]{6}$/i.test(presentation?.textColor ?? '')
    ? presentation?.textColor
    : undefined;
  const fontScale = clampResumeFontScale(presentation?.fontScale);
  const fontFamily = presentation?.fontFamily;
  const fontStack =
    fontFamily === 'serif'
      ? 'Georgia, Cambria, "Times New Roman", serif'
      : fontFamily === 'mono'
        ? 'ui-monospace, "SFMono-Regular", Consolas, monospace'
        : fontFamily === 'sans'
          ? 'Inter, ui-sans-serif, system-ui, sans-serif'
          : undefined;
  const lineHeight = presentation?.lineHeight
    ? {
        compact: 1.24,
        comfortable: 1.42,
        relaxed: 1.62,
      }[presentation.lineHeight]
    : undefined;
  const pagePadding = presentation?.pageMargin
    ? {
        narrow: '0.42in',
        standard: '0.67in',
        wide: '0.9in',
      }[presentation.pageMargin]
    : undefined;
  const sectionGap = presentation?.sectionSpacing
    ? {
        tight: '0.6rem',
        standard: '1rem',
        airy: '1.42rem',
      }[presentation.sectionSpacing]
    : undefined;
  const bodyFace = look.bodyFont ?? fontStack;

  return {
    maxWidth: '8.5in',
    padding: look.vars['--rs-margin'] ?? pagePadding ?? '0.67in',
    ...(look.vars['--rs-line']
      ? { lineHeight: Number(look.vars['--rs-line']) }
      : lineHeight
        ? { lineHeight }
        : {}),
    ...(bodyFace ? { fontFamily: bodyFace } : {}),
    ...look.vars,
    fontSize: look.vars['--rs-body-size'],
    '--resume-font-scale': fontScale,
    ...(sectionGap ? { '--resume-section-gap': sectionGap } : {}),
    ...(accentColor ? { '--resume-accent': accentColor } : {}),
    ...(textColor ? { '--resume-text-color': textColor } : {}),
  } as CSSProperties;
}
