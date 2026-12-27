/**
 * The résumé template catalog: every design described as data
 * (`catalog.json`), and the one resolution every renderer draws from — the
 * live page, the browser PDF, and (through the byte-identical copy in
 * `backend/resume/template_catalog.json`) the server's PDF and
 * Word exports. A Design-panel knob moved off a template's own bucket wins
 * over the template, exactly as it does for "Your original".
 */
import type {
  ResumeFontFamily,
  ResumeHeadingStyle,
  ResumeLineHeight,
  ResumePageMargin,
  ResumePresentation,
  ResumeSectionId,
  ResumeTextAlignment,
} from '../data/resumesApi';
import catalogJson from './catalog.json';

export type CatalogTemplateId =
  | 'classic'
  | 'classic-serif'
  | 'ivy'
  | 'compact'
  | 'executive'
  | 'modern'
  | 'minimal'
  | 'faang'
  | 'academic'
  | 'product'
  | 'editorial'
  | 'swiss'
  | 'slate'
  | 'mono'
  | 'atlas'
  | 'horizon'
  | 'timeline'
  | 'bold'
  | 'elegant'
  | 'cascade'
  | 'briefing'
  | 'graduate'
  | 'scholar'
  | 'federal'
  | 'pivot'
  | 'principal';

export type TemplateCategory = 'classic' | 'modern' | 'executive' | 'technical' | 'creative';
/** Page structure: one column, a side panel, or section titles in a margin column. */
export type TemplateLayout = 'single' | 'sidebar-left' | 'sidebar-right' | 'gutter';
export type TemplateHeader = 'left' | 'center' | 'band' | 'split';
export type TemplateHeading =
  | 'rule'
  | 'double'
  | 'dashed'
  | 'bar'
  | 'box'
  | 'plain'
  | 'ornament'
  | 'numbered';
/** Dates flush right, inline in the meta line, or in a column of their own (a timeline draws a line through it). */
export type TemplateDates = 'right' | 'inline' | 'gutter' | 'timeline';
/** Harvard-style entries lead with the firm and its place, then the role and dates. */
export type TemplateEntry = 'role-first' | 'company-first';
type ColorRole = 'accent' | 'text' | 'muted' | 'hairline';
type TemplateCase = 'upper' | 'title' | 'asis';
type ContactField = 'email' | 'phone' | 'location' | 'links';

export interface ResumeTemplateSpec {
  id: CatalogTemplateId;
  label: string;
  blurb: string;
  category: TemplateCategory;
  /** Shown to everyone; the rest are a staff preview until released. */
  public: boolean;
  layout: TemplateLayout;
  header: TemplateHeader;
  heading: TemplateHeading;
  headingCase: TemplateCase;
  /** Letter spacing in em. */
  headingTracking: number;
  headingItalic: boolean;
  dates: TemplateDates;
  entry: TemplateEntry;
  nameCase: 'upper' | 'asis';
  nameTracking: number;
  nameWeight: number;
  fonts: {
    body: ResumeFontFamily;
    bodyFace: string;
    display: ResumeFontFamily;
    displayFace: string;
  };
  /** Points at the default font scale. */
  sizes: { name: number; heading: number; body: number };
  colors: { accent: string; text: string; muted: string };
  roles: { name: ColorRole; heading: ColorRole; rule: ColorRole };
  /** The side panel or header band: the accent itself, a light tint of it, or none. */
  panel: 'solid' | 'tint' | 'none';
  metaItalic: boolean;
  bullet: string;
  separator: string;
  /** Inches. */
  margin: number;
  /** Line advance over the font size. */
  lineSpacing: number;
  /** Sections drawn in the side panel (sidebar layouts). */
  sidebar: ResumeSectionId[];
  contactOrder: ContactField[];
  runningHeader: boolean;
  pageNumbers: boolean;
}

export const TEMPLATE_CATALOG = catalogJson.templates as ResumeTemplateSpec[];

const BY_ID = new Map(TEMPLATE_CATALOG.map((spec) => [spec.id, spec]));

export function catalogTemplate(id: string | undefined): ResumeTemplateSpec | undefined {
  return id ? BY_ID.get(id as CatalogTemplateId) : undefined;
}

// ─── resolution ─────────────────────────────────────────────────────────────

const HAIRLINE = '#d1d5db';
const LINE_HEIGHTS: Record<ResumeLineHeight, number> = {
  compact: 1.24,
  comfortable: 1.42,
  relaxed: 1.62,
};
const MARGINS: Record<ResumePageMargin, number> = { narrow: 0.42, standard: 0.67, wide: 0.9 };
const KNOB_HEADING: Record<ResumeHeadingStyle, TemplateHeading> = {
  rule: 'rule',
  plain: 'plain',
  accent: 'box',
};

function hex(value: string | undefined): string | undefined {
  return /^#[0-9a-f]{6}$/i.test(value ?? '') ? value!.toLowerCase() : undefined;
}

/** `share` of `color` over white, as the DOCX accent tint mixes it. */
export function mixWithWhite(color: string, share: number): string {
  const value = hex(color) ?? '#000000';
  const parts = [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16));
  return `#${parts
    .map((part) =>
      Math.round(part * share + 255 * (1 - share))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** The Design knobs' buckets for a template's own values (the Go buckets for a measured style). */
export function templateKnobs(spec: ResumeTemplateSpec): {
  fontScale: number;
  lineHeight: ResumeLineHeight;
  pageMargin: ResumePageMargin;
  headingStyle: ResumeHeadingStyle;
  accentColor: string;
  textColor: string;
  fontFamily: ResumeFontFamily;
  headerAlignment: ResumeTextAlignment;
} {
  return {
    fontScale: 1,
    lineHeight:
      spec.lineSpacing <= 1.2 ? 'compact' : spec.lineSpacing <= 1.45 ? 'comfortable' : 'relaxed',
    pageMargin: spec.margin < 0.55 ? 'narrow' : spec.margin < 0.8 ? 'standard' : 'wide',
    headingStyle: ['rule', 'double', 'dashed'].includes(spec.heading)
      ? 'rule'
      : spec.heading === 'bar' || spec.heading === 'box'
        ? 'accent'
        : 'plain',
    accentColor: spec.colors.accent,
    textColor: spec.colors.text,
    fontFamily: spec.fonts.body,
    headerAlignment: spec.header === 'center' ? 'center' : 'left',
  };
}

/** Everything a renderer needs to draw one résumé in one template. */
export interface ResolvedTemplateDesign {
  id: CatalogTemplateId;
  layout: TemplateLayout;
  header: TemplateHeader;
  headerAlign: ResumeTextAlignment;
  heading: TemplateHeading;
  headingCase: TemplateCase;
  headingItalic: boolean;
  headingTracking: number;
  dates: TemplateDates;
  entry: TemplateEntry;
  sidebar: ResumeSectionId[];
  /** Points, the Design font scale applied. */
  nameSize: number;
  headingSize: number;
  bodySize: number;
  metaSize: number;
  lineSpacing: number;
  marginInches: number;
  bodyFamily: ResumeFontFamily;
  displayFamily: ResumeFontFamily;
  /** Named faces; absent once Design picked another family. */
  bodyFace?: string | undefined;
  displayFace?: string | undefined;
  colors: {
    text: string;
    muted: string;
    accent: string;
    name: string;
    heading: string;
    rule: string;
    /** Side panel or header band fill, and what is written on it. */
    panel?: string | undefined;
    panelText: string;
    panelMuted: string;
    panelRule: string;
  };
  nameCase: 'upper' | 'asis';
  nameTracking: number;
  nameWeight: number;
  metaItalic: boolean;
  bullet: string;
  separator: string;
  contactOrder: ContactField[];
  runningHeader: boolean;
  pageNumbers: boolean;
}

/**
 * One template under a résumé's Design choices. Rules (mirrored in Go's
 * `resolveTemplateDesign` and the browser PDF):
 * - font scale multiplies every size; line height, margins and the heading
 *   treatment take the knob only when it left the template's own bucket
 *   (accent headings draw a tinted box);
 * - an accent or text colour set in Design replaces the template's, and the
 *   panel follows the accent;
 * - a font family other than the template's body family sets every face.
 */
export function resolveTemplateDesign(
  spec: ResumeTemplateSpec,
  presentation: ResumePresentation | undefined,
): ResolvedTemplateDesign {
  const p = presentation ?? {};
  const knobs = templateKnobs(spec);
  const scale = Math.min(1.2, Math.max(0.85, Number.isFinite(p.fontScale) ? p.fontScale! : 1));
  const accent = hex(p.accentColor) ?? spec.colors.accent;
  const text = hex(p.textColor) ?? spec.colors.text;
  const muted = spec.colors.muted;
  const role = (value: ColorRole) =>
    value === 'accent' ? accent : value === 'text' ? text : value === 'muted' ? muted : HAIRLINE;
  const familyChanged = Boolean(p.fontFamily) && p.fontFamily !== spec.fonts.body;
  const panel =
    spec.panel === 'solid'
      ? accent
      : spec.panel === 'tint'
        ? mixWithWhite(accent, 0.12)
        : undefined;
  const solid = spec.panel === 'solid';
  const body = round1(spec.sizes.body * scale);
  return {
    id: spec.id,
    layout: spec.layout,
    header: spec.header,
    headerAlign: p.headerAlignment ?? knobs.headerAlignment,
    heading:
      p.headingStyle && p.headingStyle !== knobs.headingStyle
        ? KNOB_HEADING[p.headingStyle]
        : spec.heading,
    headingCase: spec.headingCase,
    headingItalic: spec.headingItalic,
    headingTracking: spec.headingTracking,
    dates: spec.dates,
    entry: spec.entry,
    sidebar: spec.layout.startsWith('sidebar') ? spec.sidebar : [],
    nameSize: round1(spec.sizes.name * scale),
    headingSize: round1(spec.sizes.heading * scale),
    bodySize: body,
    metaSize: round1(body * 0.92),
    lineSpacing:
      p.lineHeight && p.lineHeight !== knobs.lineHeight
        ? LINE_HEIGHTS[p.lineHeight]
        : spec.lineSpacing,
    marginInches:
      p.pageMargin && p.pageMargin !== knobs.pageMargin ? MARGINS[p.pageMargin] : spec.margin,
    bodyFamily: familyChanged ? p.fontFamily! : spec.fonts.body,
    displayFamily: familyChanged ? p.fontFamily! : spec.fonts.display,
    bodyFace: familyChanged ? undefined : spec.fonts.bodyFace,
    displayFace: familyChanged ? undefined : spec.fonts.displayFace,
    colors: {
      text,
      muted,
      accent,
      name: role(spec.roles.name),
      heading: role(spec.roles.heading),
      rule: role(spec.roles.rule),
      panel,
      panelText: solid ? '#ffffff' : text,
      panelMuted: solid ? mixWithWhite(accent, 0.25) : muted,
      panelRule: solid ? mixWithWhite(accent, 0.45) : role(spec.roles.rule),
    },
    nameCase: spec.nameCase,
    nameTracking: spec.nameTracking,
    nameWeight: spec.nameWeight,
    metaItalic: spec.metaItalic,
    bullet: spec.bullet,
    separator: spec.separator,
    contactOrder: spec.contactOrder,
    runningHeader: spec.runningHeader,
    pageNumbers: spec.pageNumbers,
  };
}
