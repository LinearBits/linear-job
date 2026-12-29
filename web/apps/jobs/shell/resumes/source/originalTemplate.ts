import type {
  ResumeFontFamily,
  ResumeHeadingStyle,
  ResumeLineHeight,
  ResumeMapping,
  ResumePageMargin,
  ResumePresentation,
  ResumeSourceStyle,
} from '../data/resumesApi';

/** The template that redraws a résumé the way its uploaded file looked. */
export const ORIGINAL_TEMPLATE_ID = 'original';

const GENERIC: Record<ResumeFontFamily, string> = {
  serif: 'serif',
  sans: 'sans-serif',
  mono: 'monospace',
};

/**
 * Metric-compatible stand-ins for the fonts résumés are usually set in, so a
 * device without Calibri still lays out the same lines (Carlito has Calibri's
 * widths, Tinos has Times New Roman's, and so on).
 */
const FONT_STAND_INS: Record<string, readonly string[]> = {
  'liberation sans': ['Arial', 'Helvetica', 'Arimo'],
  'liberation serif': ['Times New Roman', 'Times', 'Tinos'],
  'liberation mono': ['Courier New', 'Cousine'],
  arimo: ['Arial', 'Helvetica'],
  tinos: ['Times New Roman', 'Times'],
  carlito: ['Calibri'],
  caladea: ['Cambria', 'Georgia'],
  'dejavu sans': ['Verdana', 'Geneva'],
  'dejavu serif': ['Georgia', 'Times New Roman'],
  calibri: ['Carlito'],
  cambria: ['Caladea', 'Georgia'],
  arial: ['Helvetica', 'Arimo', 'Liberation Sans'],
  helvetica: ['Arial', 'Arimo', 'Liberation Sans'],
  'helvetica neue': ['Helvetica', 'Arial'],
  'times new roman': ['Times', 'Tinos', 'Liberation Serif'],
  times: ['Times New Roman', 'Tinos', 'Liberation Serif'],
  georgia: ['Gelasio', 'Cambria'],
  garamond: ['EB Garamond', 'Garamond Premier Pro', 'Georgia'],
  'eb garamond': ['Garamond', 'Georgia'],
  'book antiqua': ['Palatino Linotype', 'Palatino', 'P052'],
  palatino: ['Palatino Linotype', 'Book Antiqua', 'P052'],
  'palatino linotype': ['Palatino', 'Book Antiqua', 'P052'],
  'courier new': ['Courier', 'Cousine', 'Liberation Mono'],
  verdana: ['DejaVu Sans', 'Geneva'],
  tahoma: ['Verdana', 'DejaVu Sans'],
  'trebuchet ms': ['Helvetica', 'Arial'],
  'segoe ui': ['system-ui', 'Helvetica Neue', 'Arial'],
  roboto: ['Helvetica Neue', 'Arial'],
  lato: ['Helvetica Neue', 'Arial'],
  'open sans': ['Helvetica Neue', 'Arial'],
  'source sans pro': ['Helvetica Neue', 'Arial'],
  'computer modern': ['Latin Modern Roman', 'CMU Serif', 'Times New Roman'],
  'cmu serif': ['Latin Modern Roman', 'Times New Roman'],
  'latin modern roman': ['CMU Serif', 'Times New Roman'],
};

/** Strips characters that would break out of a CSS font-family value. */
function cleanFontName(name: string | undefined): string {
  return (name ?? '')
    .replace(/["';{}\\<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
}

function quoteFont(name: string): string {
  return /^[a-z-]+$/i.test(name) && name !== 'serif' ? name : `"${name}"`;
}

/** A CSS font stack that tries the file's own font first, then close stand-ins. */
export function sourceFontStack(
  name: string | undefined,
  family: ResumeFontFamily | string | undefined,
): string | undefined {
  const clean = cleanFontName(name);
  const generic = GENERIC[(family as ResumeFontFamily) ?? 'sans'] ?? 'sans-serif';
  if (!clean) return family && family in GENERIC ? generic : undefined;
  const standIns = FONT_STAND_INS[clean.toLowerCase()] ?? [];
  return [clean, ...standIns]
    .filter((font, index, all) => all.indexOf(font) === index)
    .map(quoteFont)
    .concat(generic)
    .join(', ');
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function bounded(
  value: number | undefined,
  min: number,
  max: number,
  lo: number,
  hi: number,
): number | undefined {
  const raw = finite(value, min, max);
  return raw !== undefined ? clamp(raw, lo, hi) : undefined;
}

function finite(value: number | undefined, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : undefined;
}

function hex(value: string | undefined): string | undefined {
  return /^#[0-9a-f]{6}$/i.test(value ?? '') ? value!.toLowerCase() : undefined;
}

/** The knob values the server derived from a measured style (mirrors the Go buckets). */
export function detectedKnobs(style: ResumeSourceStyle): {
  fontScale?: number;
  lineHeight?: ResumeLineHeight;
  pageMargin?: ResumePageMargin;
  headingStyle: ResumeHeadingStyle;
  accentColor?: string;
} {
  const body = finite(style.bodySize, 6, 48);
  const spacing = finite(style.lineSpacing, 0.9, 2.2);
  const margin = finite(style.marginInches, 0.2, 1.5);
  const accent = hex(style.headingColor) ?? hex(style.nameColor);
  return {
    ...(body ? { fontScale: Math.round(clamp(body / 10.5, 0.85, 1.2) * 100) / 100 } : {}),
    ...(spacing
      ? { lineHeight: spacing <= 1.2 ? 'compact' : spacing <= 1.45 ? 'comfortable' : 'relaxed' }
      : {}),
    ...(margin
      ? { pageMargin: margin < 0.55 ? 'narrow' : margin < 0.8 ? 'standard' : 'wide' }
      : {}),
    headingStyle: style.headingRule
      ? 'rule'
      : accent && hex(style.headingColor)
        ? 'accent'
        : 'plain',
    ...(accent ? { accentColor: accent } : {}),
  };
}

const LINE_HEIGHTS: Record<ResumeLineHeight, number> = {
  compact: 1.24,
  comfortable: 1.42,
  relaxed: 1.62,
};
const MARGINS: Record<ResumePageMargin, number> = { narrow: 0.42, standard: 0.67, wide: 0.9 };

const CASES = { upper: 'uppercase', title: 'capitalize', asis: 'none' } as const;

/** Accent headings on a file with no colour of its own (Word's heading blue). */
const ACCENT_HEADING_FALLBACK = '#2f5496';

export interface OriginalTemplateLook {
  /** CSS custom properties for the page root. */
  vars: Record<`--rs-${string}`, string>;
  /** Body face for the root's inline font-family. */
  bodyFont?: string | undefined;
  /** Contact items and links on one line, joined like the file joined them. */
  contactSeparator?: string | undefined;
  dateAlign: 'right' | 'inline';
  /** The heading treatment actually drawn (Design changes win over the measurement). */
  headingStyle: ResumeHeadingStyle;
  /** Contact items in the file's order. */
  contactOrder?: readonly string[] | undefined;
}

/**
 * Resolves the `original` template's look: the measured style, except where the
 * Design panel has since moved a knob away from what was measured — then the
 * person's choice wins (a new accent colours name and headings alike, a new
 * font family drops the file's font, a smaller scale shrinks every size).
 */
export function originalTemplateLook(
  presentation: ResumePresentation | undefined,
): OriginalTemplateLook {
  const style = presentation?.sourceStyle ?? {};
  const detected = detectedKnobs(style);
  const p = presentation ?? {};

  // As the exports decide it: only a measured family can have been changed.
  const familyChanged =
    p.fontFamily !== undefined &&
    style.bodyFamily !== undefined &&
    p.fontFamily !== style.bodyFamily;
  const ratio =
    p.fontScale !== undefined && detected.fontScale
      ? clamp(p.fontScale / detected.fontScale, 0.7, 1.4)
      : 1;
  const accentChanged =
    hex(p.accentColor) !== undefined && hex(p.accentColor) !== detected.accentColor;
  const headingChanged = Boolean(p.headingStyle && p.headingStyle !== detected.headingStyle);
  const headingStyle = headingChanged ? p.headingStyle! : detected.headingStyle;

  const body = bounded(style.bodySize, 6, 48, 9.5, 12) ?? 10.5;
  const heading =
    bounded(style.headingSize, 6, 48, 10, 14) ?? clamp(Math.max(body + 1, body * 1.1), 10, 14);
  const name = bounded(style.nameSize, 8, 64, 16, 26) ?? clamp(Math.max(heading * 1.6, 18), 16, 26);
  const pt = (value: number) => `${Math.round(value * ratio * 10) / 10}pt`;

  const lineHeight =
    p.lineHeight && p.lineHeight !== detected.lineHeight
      ? LINE_HEIGHTS[p.lineHeight]
      : bounded(style.lineSpacing, 0.9, 2.2, 1.18, 1.55);
  const margin =
    p.pageMargin && p.pageMargin !== detected.pageMargin
      ? MARGINS[p.pageMargin]
      : bounded(style.marginInches, 0.2, 1.5, 0.45, 0.9);

  const accent = hex(p.accentColor);
  // A measured name colour never spills onto black headings, or the reverse —
  // unless Design asked for accent headings, which take the accent colour.
  const headingColor = accentChanged
    ? accent
    : (hex(style.headingColor) ??
      (headingChanged && headingStyle === 'accent'
        ? (accent ?? hex(style.nameColor) ?? ACCENT_HEADING_FALLBACK)
        : undefined));
  // No measured name colour means the file's name was in the text colour.
  const nameColor = accentChanged ? accent : hex(style.nameColor);
  const textColor = hex(p.textColor) ?? hex(style.textColor) ?? '#111111';
  const metaColor = hex(style.metaColor) ?? textColor;
  const ruleColor = headingColor ?? textColor;

  const bodyFont = familyChanged ? undefined : sourceFontStack(style.bodyFont, style.bodyFamily);
  const headingFont = familyChanged
    ? undefined
    : sourceFontStack(style.headingFont || style.bodyFont, style.headingFamily ?? style.bodyFamily);
  const nameFont = familyChanged
    ? undefined
    : sourceFontStack(
        style.nameFont || style.headingFont || style.bodyFont,
        style.nameFamily ?? style.headingFamily ?? style.bodyFamily,
      );
  const glyph = (style.bulletGlyph ?? '').trim().slice(0, 2) || '•';
  const separator = (style.contactSeparator ?? '').trim().slice(0, 3);

  const vars: OriginalTemplateLook['vars'] = {
    '--rs-body-size': pt(body),
    '--rs-meta-size': pt(body * 0.96),
    '--rs-heading-size': pt(heading),
    '--rs-name-size': pt(name),
    '--rs-heading-weight': style.headingBold === false ? '400' : '700',
    '--rs-heading-case': CASES[style.headingCase ?? 'asis'] ?? 'none',
    '--rs-name-case': style.nameCase === 'upper' ? 'uppercase' : 'none',
    '--rs-text': textColor,
    '--rs-meta': metaColor,
    '--rs-heading-color': headingColor ?? textColor,
    '--rs-name-color': nameColor ?? textColor,
    '--rs-rule': headingStyle === 'rule' ? `1px solid ${ruleColor}` : '0',
    '--rs-bullet': JSON.stringify(glyph),
    '--rs-meta-style': style.metaItalic ? 'italic' : 'normal',
  };
  if (lineHeight) vars['--rs-line'] = String(lineHeight);
  if (margin) vars['--rs-margin'] = `${margin}in`;
  if (bodyFont) vars['--rs-body-font'] = bodyFont;
  if (headingFont) vars['--rs-heading-font'] = headingFont;
  if (nameFont) vars['--rs-name-font'] = nameFont;

  return {
    vars,
    bodyFont,
    contactSeparator: separator || undefined,
    dateAlign: style.dateAlign === 'inline' ? 'inline' : 'right',
    headingStyle,
    contactOrder: style.contactOrder?.length ? style.contactOrder : undefined,
  };
}

/** Whether a mapping carries a measured design to restore. */
export function hasSourceStyle(presentation: ResumePresentation | undefined): boolean {
  const style = presentation?.sourceStyle;
  return Boolean(style && (style.bodyFont || style.bodySize || style.headingFont));
}

/**
 * The presentation that puts a résumé back on its original look: the measured
 * knobs and style, keeping what is about content (order, titles, hidden
 * sections, locks).
 */
export function restoreOriginalLook(
  current: ResumePresentation | undefined,
  detected: ResumePresentation | null | undefined,
  measured?: ResumeSourceStyle | undefined,
): ResumePresentation {
  const style = detected?.sourceStyle ?? measured ?? current?.sourceStyle ?? {};
  const knobs = detectedKnobs(style);
  return {
    ...(detected ?? {}),
    ...(knobs.fontScale !== undefined ? { fontScale: knobs.fontScale } : {}),
    ...(knobs.lineHeight ? { lineHeight: knobs.lineHeight } : {}),
    ...(knobs.pageMargin ? { pageMargin: knobs.pageMargin } : {}),
    headingStyle: knobs.headingStyle,
    ...(knobs.accentColor ? { accentColor: knobs.accentColor } : { accentColor: undefined }),
    textColor: hex(style.textColor),
    fontFamily: style.bodyFamily,
    headerAlignment: style.headerAlign ?? detected?.headerAlignment,
    sourceStyle: style,
    sectionOrder: current?.sectionOrder ?? detected?.sectionOrder,
    sectionTitles: current?.sectionTitles ?? detected?.sectionTitles,
    sectionAlignments: current?.sectionAlignments,
    sectionBulletStyles: current?.sectionBulletStyles,
    hiddenSections: current?.hiddenSections,
    lockedTargets: current?.lockedTargets,
  };
}

/**
 * The mapping moved onto another template. Leaving `original` drops the knobs
 * that still hold the values measured off the file, so the new template shows
 * its own defaults rather than the file's; anything changed in Design stays.
 * Coming back needs nothing: an unset knob reads as the measured one.
 */
export function withTemplate(mapping: ResumeMapping, templateId: string): ResumeMapping {
  const presentation = mapping.presentation;
  const style = presentation?.sourceStyle;
  if (templateId === ORIGINAL_TEMPLATE_ID || !presentation || !style) {
    return { ...mapping, templateId };
  }
  const knobs = detectedKnobs(style);
  const next: ResumePresentation = { ...presentation };
  if (knobs.fontScale !== undefined && next.fontScale === knobs.fontScale) delete next.fontScale;
  if (knobs.lineHeight && next.lineHeight === knobs.lineHeight) delete next.lineHeight;
  if (knobs.pageMargin && next.pageMargin === knobs.pageMargin) delete next.pageMargin;
  if (next.headingStyle === knobs.headingStyle) delete next.headingStyle;
  if (knobs.accentColor && hex(next.accentColor) === knobs.accentColor) delete next.accentColor;
  if (style.bodyFamily && next.fontFamily === style.bodyFamily) delete next.fontFamily;
  if (hex(style.textColor) && hex(next.textColor) === hex(style.textColor)) delete next.textColor;
  if (next.headerAlignment === (style.headerAlign ?? 'left')) delete next.headerAlignment;
  return { ...mapping, templateId, presentation: next };
}
