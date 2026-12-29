import type {
  ResumeCertificationEntry,
  ResumeFontFamily,
  ResumeHeadingStyle,
  ResumeLineHeight,
  ResumeMapping,
  ResumePageMargin,
  ResumePresentation,
  ResumeSectionId,
  ResumeSectionSpacing,
  ResumeSourceStyle,
  ResumeTextAlignment,
} from '../data/resumesApi';
import { detectedKnobs, originalTemplateLook } from '../source/originalTemplate';
import {
  catalogTemplate,
  resolveTemplateDesign,
  templateKnobs,
  type CatalogTemplateId,
  type ResolvedTemplateDesign,
} from '../templates/templateCatalog';
import { tidyResumeText } from '@/platform/api/resumesApi';

export const PAGE_WIDTH = 612;
export const PAGE_HEIGHT = 792;
export const MAX_FIELD_LENGTH = 20_000;
export const MAX_TITLE_LENGTH = 120;
export const MAX_COLLECTION_LENGTH = 500;
export const MAX_BULLETS_PER_ENTRY = 1_000;
const MAX_TOTAL_CHARACTERS = 250_000;
const MAX_TOTAL_BLOCKS = 5_000;
export const MAX_PAGES = 100;

export const SECTION_IDS: ResumeSectionId[] = [
  'summary',
  'skills',
  'experience',
  'projects',
  'education',
  'certifications',
  'awards',
  'publications',
  'languages',
];

export const SECTION_TITLES: Record<ResumeSectionId, string> = {
  summary: 'Summary',
  skills: 'Skills',
  experience: 'Experience',
  projects: 'Projects',
  education: 'Education',
  certifications: 'Certifications',
  awards: 'Awards',
  publications: 'Publications',
  languages: 'Languages',
};

export const ALIGNMENTS = new Set<ResumeTextAlignment>(['left', 'center', 'right']);
const FONT_FAMILIES = new Set<ResumeFontFamily>(['serif', 'sans', 'mono']);
const LINE_HEIGHTS = new Set<ResumeLineHeight>(['compact', 'comfortable', 'relaxed']);
const PAGE_MARGINS = new Set<ResumePageMargin>(['narrow', 'standard', 'wide']);
const SECTION_SPACINGS = new Set<ResumeSectionSpacing>(['tight', 'standard', 'airy']);
const HEADING_STYLES = new Set<ResumeHeadingStyle>(['rule', 'plain', 'accent']);

/** "Your original"'s knob defaults, from the style measured off the upload. */
interface TemplateDefaults {
  accentColor: string;
  textColor: string;
  fontFamily: ResumeFontFamily;
  baseFontSize: number;
  lineHeight: ResumeLineHeight;
  pageMargin: ResumePageMargin;
  sectionSpacing: ResumeSectionSpacing;
  headingStyle: ResumeHeadingStyle;
  headerAlignment: ResumeTextAlignment;
}

const MARGIN_POINTS: Record<ResumePageMargin, number> = {
  narrow: 30.24,
  standard: 48.24,
  wide: 64.8,
};

export const LINE_HEIGHT_MULTIPLIERS: Record<ResumeLineHeight, number> = {
  compact: 1.24,
  comfortable: 1.42,
  relaxed: 1.62,
};

export const SECTION_GAPS: Record<ResumeSectionSpacing, number> = {
  tight: 7.2,
  standard: 12,
  airy: 17,
};

export interface SelectableResumePdfTheme {
  templateId: CatalogTemplateId | 'original';
  accentColor: string;
  textColor: string;
  fontFamily: ResumeFontFamily;
  fontScale: number;
  baseFontSize: number;
  lineHeight: ResumeLineHeight;
  pageMargin: ResumePageMargin;
  sectionSpacing: ResumeSectionSpacing;
  headingStyle: ResumeHeadingStyle;
  headerAlignment: ResumeTextAlignment;
  /** "Your original": the measured design, resolved the way the live page draws it. */
  source?: OriginalPdfLook | undefined;
  /** A catalog template under the résumé's Design choices (the live page's resolution). */
  design?: ResolvedTemplateDesign | undefined;
}

/** The uploaded file's design in PDF terms (sizes already carry Design's font scale). */
interface OriginalPdfLook {
  bodySize: number;
  metaSize: number;
  nameSize: number;
  headingSize: number;
  textColor: string;
  metaColor: string;
  nameColor: string;
  headingColor: string;
  ruleColor: string;
  headingCase: 'upper' | 'title' | 'asis';
  nameUpper: boolean;
  headingBold: boolean;
  headingRule: boolean;
  metaItalic: boolean;
  datesRight: boolean;
  bullet: string;
  separator: string;
  contactOrder: readonly string[];
  headingFamily: ResumeFontFamily;
  nameFamily: ResumeFontFamily;
  /** Line advance over the font size, and the page margin, when measured. */
  lineSpacing?: number | undefined;
  marginPoints?: number | undefined;
  runningHeader: boolean;
  pageNumbers: boolean;
}

export interface SelectableResumeEntry {
  kind: 'entry';
  primary: string;
  secondary?: string;
  meta?: string;
  detail?: string;
  /** Flush right on the primary line, or in the dates column of gutter/timeline templates. */
  dates?: string | undefined;
  /** Flush right on the primary line (a Harvard entry's location). */
  aside?: string | undefined;
  /** An italic line under the primary one (a Harvard entry's role); dates then sit on it. */
  subtitle?: string | undefined;
  bullets: string[];
}

export interface SelectableResumeParagraph {
  kind: 'paragraph';
  text: string;
  bullet?: boolean;
  /** Bold lead-in on the same line ("Languages:", a degree). */
  lead?: string | undefined;
  /** Between the lead and the text; a space unless set (" | " after a degree). */
  leadSeparator?: string | undefined;
  /** A muted line under the paragraph (education details). */
  detail?: string | undefined;
  /** Flush right on the first line, or in the dates column. */
  dates?: string | undefined;
}

export interface SelectableResumeSection {
  id: ResumeSectionId;
  bulletGlyph?: string | undefined;
  title: string;
  alignment: ResumeTextAlignment;
  blocks: Array<SelectableResumeEntry | SelectableResumeParagraph>;
}

export interface SelectableResumeContent {
  theme: SelectableResumePdfTheme;
  header: {
    name: string;
    headline: string;
    tagline: string;
    contact: string;
    links: string;
    alignment: ResumeTextAlignment;
    /** The contact line's items, one per line in a split header. */
    contactItems?: string[] | undefined;
  };
  sections: SelectableResumeSection[];
}

const EXTRA_WIN_ANSI = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

function isWinAnsiCharacter(character: string): boolean {
  const code = character.codePointAt(0)!;
  return (
    character === '\n' ||
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0x00a0 && code <= 0x00ff) ||
    EXTRA_WIN_ANSI.has(code)
  );
}

export function containsNonWinAnsi(value: string): boolean {
  for (const character of value) {
    if (!isWinAnsiCharacter(character)) return true;
  }
  return false;
}

export function pdfSafeText(value: string): string {
  let result = '';
  for (const character of value) {
    if (isWinAnsiCharacter(character)) {
      result += character;
      continue;
    }
    const folded = character.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    result += /^[\x20-\x7e]+$/.test(folded) ? folded : '?';
  }
  return result;
}

export function enumValue<T extends string>(value: unknown, values: Set<T>, fallback: T): T {
  return typeof value === 'string' && values.has(value as T) ? (value as T) : fallback;
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function removeControlCharacters(value: string): string {
  let result = '';
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (character === '\n' || character === '\t' || (code >= 32 && code !== 127)) {
      result += character;
    }
  }
  return result;
}

function truncateUtf16(value: string, maxLength: number): string {
  let bounded = value.slice(0, Math.max(0, maxLength));
  if (/[\uD800-\uDBFF]$/.test(bounded)) bounded = bounded.slice(0, -1);
  return bounded;
}

function cleanText(value: unknown, maxLength = MAX_FIELD_LENGTH): string {
  if (typeof value !== 'string') return '';
  const bounded = truncateUtf16(value, maxLength);
  return removeControlCharacters(bounded.replace(/\r\n?/g, '\n')).trim();
}

export function inlineText(value: unknown, maxLength = MAX_FIELD_LENGTH): string {
  return tidyResumeText(cleanText(value, maxLength));
}

export function limitedArray<T>(value: unknown, maxLength = MAX_COLLECTION_LENGTH): T[] {
  return Array.isArray(value) ? (value.slice(0, maxLength) as T[]) : [];
}

export function safeCertification(value: ResumeCertificationEntry): {
  name: string;
  issuer: string;
  date: string;
  url: string;
} {
  if (typeof value === 'string') {
    return { name: inlineText(value), issuer: '', date: '', url: '' };
  }
  return {
    name: inlineText(value?.name),
    issuer: inlineText(value?.issuer),
    date: inlineText(value?.date),
    url: inlineText(value?.url),
  };
}

/** Parser-internal labels ("parsed", "general") never print. */
export function visibleSkillCategory(value: unknown): string {
  const category = inlineText(value);
  return category && !['parsed', 'general'].includes(category.toLowerCase()) ? category : '';
}

export function populatedBlocks(
  blocks: Array<SelectableResumeEntry | SelectableResumeParagraph | undefined>,
): Array<SelectableResumeEntry | SelectableResumeParagraph> {
  return blocks.filter((block): block is SelectableResumeEntry | SelectableResumeParagraph => {
    if (!block) return false;
    if (block.kind === 'paragraph') return Boolean(block.text || block.lead);
    return Boolean(
      block.primary || block.secondary || block.meta || block.detail || block.bullets.length > 0,
    );
  });
}

export function resolveSectionOrder(value: unknown): ResumeSectionId[] {
  const seen = new Set<ResumeSectionId>();
  const result: ResumeSectionId[] = [];
  for (const id of limitedArray<unknown>(value, SECTION_IDS.length)) {
    if (typeof id !== 'string' || !SECTION_IDS.includes(id as ResumeSectionId)) continue;
    const section = id as ResumeSectionId;
    if (seen.has(section)) continue;
    seen.add(section);
    result.push(section);
  }
  for (const section of SECTION_IDS) {
    if (!seen.has(section)) result.push(section);
  }
  return result;
}

interface ContentBudget {
  takeText(value: unknown, maxLength?: number): string;
  takeInline(value: unknown, maxLength?: number): string;
  takeLiteral(value: string): string;
  claimBlock(): boolean;
}

export function createContentBudget(): ContentBudget {
  let remainingCharacters = MAX_TOTAL_CHARACTERS;
  let remainingBlocks = MAX_TOTAL_BLOCKS;
  const spend = (value: string) => {
    const result = truncateUtf16(value, remainingCharacters);
    remainingCharacters -= result.length;
    return result;
  };
  return {
    takeText(value, maxLength = MAX_FIELD_LENGTH) {
      if (typeof value !== 'string' || remainingCharacters <= 0) return '';
      return spend(cleanText(value, Math.min(maxLength, remainingCharacters)));
    },
    takeInline(value, maxLength = MAX_FIELD_LENGTH) {
      if (typeof value !== 'string' || remainingCharacters <= 0) return '';
      return spend(inlineText(value, Math.min(maxLength, remainingCharacters)));
    },
    takeLiteral(value) {
      return remainingCharacters > 0 ? spend(value) : '';
    },
    claimBlock() {
      if (remainingBlocks <= 0) return false;
      remainingBlocks -= 1;
      return true;
    },
  };
}

/** "Your original": the defaults come from the style measured off the upload. */
function originalDefaults(style: ResumeSourceStyle | undefined): TemplateDefaults {
  const knobs = detectedKnobs(style ?? {});
  return {
    accentColor: knobs.accentColor ?? '#111111',
    textColor: isHexColor(style?.textColor) ? style.textColor.toLowerCase() : '#111111',
    fontFamily: enumValue(style?.bodyFamily, FONT_FAMILIES, 'sans'),
    // fontScale already carries body size / 10.5.
    baseFontSize: 10.5,
    lineHeight: knobs.lineHeight ?? 'comfortable',
    pageMargin: knobs.pageMargin ?? 'standard',
    sectionSpacing: 'standard',
    headingStyle: knobs.headingStyle,
    headerAlignment: enumValue(style?.headerAlign, ALIGNMENTS, 'left'),
  };
}

/** A glyph the standard fonts can draw, else the fallback. */
export function winAnsiGlyph(glyph: string | undefined, fallback: string): string {
  const value = (glyph ?? '').trim();
  return value && [...value].every(isWinAnsiCharacter) ? value : fallback;
}

/** "Your original" in PDF terms, from the same resolution the live page uses. */
function originalPdfLook(
  presentation: ResumePresentation | undefined,
  family: ResumeFontFamily,
): OriginalPdfLook {
  const look = originalTemplateLook(presentation);
  const style = presentation?.sourceStyle ?? {};
  const vars = look.vars;
  const points = (value: string | undefined, fallback: number) => {
    const parsed = Number.parseFloat(value ?? '');
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  const color = (value: string | undefined, fallback: string) =>
    isHexColor(value) ? value.toLowerCase() : fallback;
  const textColor = color(vars['--rs-text'], '#111111');
  const headingColor = color(vars['--rs-heading-color'], textColor);
  const bodySize = points(vars['--rs-body-size'], 10.5);
  // A family picked in Design sets every face, as on the page.
  const familyChanged =
    presentation?.fontFamily !== undefined &&
    style.bodyFamily !== undefined &&
    presentation.fontFamily !== style.bodyFamily;
  const measured = (value: ResumeFontFamily | undefined) =>
    familyChanged ? family : enumValue(value, FONT_FAMILIES, family);
  const lineSpacing = Number(vars['--rs-line']);
  const margin = Number.parseFloat(vars['--rs-margin'] ?? '');
  let bullet = '•';
  try {
    bullet = winAnsiGlyph(JSON.parse(vars['--rs-bullet'] ?? '""') as string, '•');
  } catch {
    // An unreadable glyph keeps the round bullet.
  }
  return {
    bodySize,
    metaSize: points(vars['--rs-meta-size'], bodySize * 0.96),
    nameSize: points(vars['--rs-name-size'], bodySize * 2.2),
    headingSize: points(vars['--rs-heading-size'], bodySize * 1.15),
    textColor,
    metaColor: color(vars['--rs-meta'], textColor),
    nameColor: color(vars['--rs-name-color'], textColor),
    headingColor,
    ruleColor: color(/#[0-9a-f]{6}/i.exec(vars['--rs-rule'] ?? '')?.[0], headingColor),
    headingCase:
      style.headingCase === 'upper' || style.headingCase === 'title' ? style.headingCase : 'asis',
    nameUpper: style.nameCase === 'upper',
    headingBold: vars['--rs-heading-weight'] !== '400',
    headingRule: look.headingStyle === 'rule',
    metaItalic: style.metaItalic === true,
    datesRight: look.dateAlign === 'right',
    bullet,
    separator: winAnsiGlyph(look.contactSeparator, '|'),
    contactOrder: look.contactOrder ?? [],
    headingFamily: measured(style.headingFamily ?? style.bodyFamily),
    nameFamily: measured(style.nameFamily ?? style.headingFamily ?? style.bodyFamily),
    lineSpacing: Number.isFinite(lineSpacing) && lineSpacing > 0 ? lineSpacing : undefined,
    marginPoints: Number.isFinite(margin) && margin > 0 ? margin * 72 : undefined,
    runningHeader: style.runningHeader === true,
    pageNumbers: style.pageNumbers === true,
  };
}

export function marginPoints(theme: SelectableResumePdfTheme): number {
  if (theme.source?.marginPoints) return theme.source.marginPoints;
  if (theme.design) return theme.design.marginInches * 72;
  return MARGIN_POINTS[theme.pageMargin];
}

/** Only the Design values that are well formed reach the catalog resolution. */
function cleanPresentation(presentation: ResumePresentation | undefined): ResumePresentation {
  const p = presentation ?? {};
  const scale = p.fontScale;
  return {
    ...(isHexColor(p.accentColor) ? { accentColor: p.accentColor } : {}),
    ...(isHexColor(p.textColor) ? { textColor: p.textColor } : {}),
    ...(FONT_FAMILIES.has(p.fontFamily as ResumeFontFamily) ? { fontFamily: p.fontFamily } : {}),
    ...(typeof scale === 'number' && Number.isFinite(scale) ? { fontScale: scale } : {}),
    ...(LINE_HEIGHTS.has(p.lineHeight as ResumeLineHeight) ? { lineHeight: p.lineHeight } : {}),
    ...(PAGE_MARGINS.has(p.pageMargin as ResumePageMargin) ? { pageMargin: p.pageMargin } : {}),
    ...(HEADING_STYLES.has(p.headingStyle as ResumeHeadingStyle)
      ? { headingStyle: p.headingStyle }
      : {}),
    ...(ALIGNMENTS.has(p.headerAlignment as ResumeTextAlignment)
      ? { headerAlignment: p.headerAlignment }
      : {}),
  };
}

export function resolveSelectableResumePdfTheme(mapping: ResumeMapping): SelectableResumePdfTheme {
  const requestedTemplate = inlineText(mapping?.templateId, 32);
  const presentation = mapping?.presentation;
  const rawScale = presentation?.fontScale;
  const fontScale = Number.isFinite(rawScale)
    ? Math.min(1.2, Math.max(0.85, rawScale as number))
    : 1;
  const sectionSpacing = enumValue(presentation?.sectionSpacing, SECTION_SPACINGS, 'standard');

  if (requestedTemplate !== 'original') {
    // Every other id is a catalog template (unknown ids draw Classic), resolved
    // exactly as the live page resolves it.
    const spec = catalogTemplate(requestedTemplate) ?? catalogTemplate('classic')!;
    const design = resolveTemplateDesign(spec, cleanPresentation(presentation));
    const knobs = templateKnobs(spec);
    return {
      templateId: spec.id,
      design,
      accentColor: design.colors.accent,
      textColor: design.colors.text,
      fontFamily: design.bodyFamily,
      fontScale,
      baseFontSize: design.bodySize,
      lineHeight: enumValue(presentation?.lineHeight, LINE_HEIGHTS, knobs.lineHeight),
      pageMargin: enumValue(presentation?.pageMargin, PAGE_MARGINS, knobs.pageMargin),
      sectionSpacing,
      headingStyle: enumValue(presentation?.headingStyle, HEADING_STYLES, knobs.headingStyle),
      headerAlignment: enumValue(design.headerAlign, ALIGNMENTS, knobs.headerAlignment),
    };
  }

  const defaults = originalDefaults(presentation?.sourceStyle);
  const fontFamily = enumValue(presentation?.fontFamily, FONT_FAMILIES, defaults.fontFamily);
  return {
    templateId: 'original',
    source: originalPdfLook(presentation, fontFamily),
    accentColor: isHexColor(presentation?.accentColor)
      ? presentation.accentColor.toLowerCase()
      : defaults.accentColor,
    textColor: isHexColor(presentation?.textColor)
      ? presentation.textColor.toLowerCase()
      : defaults.textColor,
    fontFamily,
    fontScale,
    baseFontSize: defaults.baseFontSize * fontScale,
    lineHeight: enumValue(presentation?.lineHeight, LINE_HEIGHTS, defaults.lineHeight),
    pageMargin: enumValue(presentation?.pageMargin, PAGE_MARGINS, defaults.pageMargin),
    sectionSpacing,
    headingStyle: enumValue(presentation?.headingStyle, HEADING_STYLES, defaults.headingStyle),
    headerAlignment: enumValue(presentation?.headerAlignment, ALIGNMENTS, defaults.headerAlignment),
  };
}
