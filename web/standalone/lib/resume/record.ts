// ─── display hygiene ────────────────────────────────────────────────────────
// Parsed text often carries the husk of something the parser lifted out — a
// date range removed from "Northwind Payments (2021 – Present)" leaves
// "Northwind Payments ()". Every renderer (live preview, PDF, Learn's
// translation) and the editor's save path run fields through here so a missing
// value never prints as empty brackets or a dangling separator.

const EMPTY_BRACKETS = /\s*(?:\(\s*\)|\[\s*\]|\{\s*\})/g;
const EDGE_SEPARATORS = /^[\s·•|,;–—]+|[\s·•|,;–—]+$/g;

/** One inline value with empty brackets, edge separators and runs of space removed. */
export function tidyResumeText(value: string | null | undefined): string {
  if (!value) return '';
  let text = value.replace(/\s+/g, ' ');
  let previous = '';
  // Removing "()" can expose another husk ("( () )"), so repeat until stable.
  while (previous !== text) {
    previous = text;
    text = text.replace(EMPTY_BRACKETS, '');
  }
  return text.replace(EDGE_SEPARATORS, '').trim();
}

/** Joins only the parts that still say something after tidying. */
export function joinPresent(
  parts: readonly (string | null | undefined)[],
  separator: string,
): string {
  return parts.map(tidyResumeText).filter(Boolean).join(separator);
}

// ─── the record ─────────────────────────────────────────────────────────────

interface ResumeContact {
  name: string;
  /** The title under the name ("Senior Software Engineer"). */
  headline?: string | undefined;
  /** The focus line under the headline ("Java Full Stack | React | AWS"). */
  tagline?: string | undefined;
  email: string;
  phone: string;
  location: string;
  links: string[];
}

export interface ResumeBullet {
  text: string;
  tags: string[];
}

export interface ResumeSkill {
  name: string;
  category: string;
  tags: string[];
  weight: number;
}

export interface ResumeExperience {
  company: string;
  role: string;
  location?: string;
  start: string;
  end: string;
  current?: boolean;
  bullets: ResumeBullet[];
}

export interface ResumeProject {
  name: string;
  /** The line beside the name ("Independent Product Development"). */
  role?: string | undefined;
  link?: string;
  tags: string[];
  bullets: ResumeBullet[];
}

export interface ResumeEducation {
  school: string;
  degree: string;
  location?: string;
  start: string;
  end: string;
  details: string;
}

export interface ResumeCertification {
  name: string;
  issuer?: string;
  date?: string;
  url?: string;
}

/** Stored résumés may still hold legacy bare strings; always read via `certList`. */
export type ResumeCertificationEntry = string | ResumeCertification;

/** Normalizes legacy string certifications into the structured form. */
export function certList(raw: ResumeCertificationEntry[] | undefined): ResumeCertification[] {
  return (raw ?? []).map((c) => (typeof c === 'string' ? { name: c } : c));
}

/** One human-readable line for a credential (mirrors the server's Display()). */
export function certLabel(c: ResumeCertification): string {
  return joinPresent([c.name, c.issuer, c.date], ' — ');
}

export const RESUME_SECTION_IDS = [
  'summary',
  'skills',
  'experience',
  'projects',
  'education',
  'certifications',
  'awards',
  'publications',
  'languages',
] as const;

export type ResumeSectionId = (typeof RESUME_SECTION_IDS)[number];
export type ResumeTextAlignment = 'left' | 'center' | 'right';
export type ResumeFontFamily = 'serif' | 'sans' | 'mono';
export type ResumeLineHeight = 'compact' | 'comfortable' | 'relaxed';
export type ResumePageMargin = 'narrow' | 'standard' | 'wide';
export type ResumeSectionSpacing = 'tight' | 'standard' | 'airy';
export type ResumeHeadingStyle = 'rule' | 'plain' | 'accent';
export type ResumeSkillLayout = 'inline' | 'chips' | 'grouped';

export interface ResumePresentation {
  /** Hex color used for headings, rules, and other template accents. */
  accentColor?: string | undefined;
  /** Hex color used for the main résumé text. */
  textColor?: string | undefined;
  headerAlignment?: ResumeTextAlignment | undefined;
  /** Unknown/future sections are ignored and newly supported sections append safely. */
  sectionOrder?: ResumeSectionId[] | undefined;
  sectionAlignments?: Partial<Record<ResumeSectionId, ResumeTextAlignment>> | undefined;
  fontFamily?: ResumeFontFamily | undefined;
  /** Relative body type scale. The renderer clamps this to 0.85–1.2. */
  fontScale?: number | undefined;
  lineHeight?: ResumeLineHeight | undefined;
  pageMargin?: ResumePageMargin | undefined;
  sectionSpacing?: ResumeSectionSpacing | undefined;
  headingStyle?: ResumeHeadingStyle | undefined;
  skillLayout?: ResumeSkillLayout | undefined;
  hiddenSections?: ResumeSectionId[] | undefined;
  sectionTitles?: Partial<Record<ResumeSectionId, string>> | undefined;
  /** Editor-only state; exports ignore it while preserving it for future sessions. */
  lockedTargets?: string[] | undefined;
  /**
   * The design measured off the uploaded PDF/DOCX. The `original` template
   * draws from it, and it survives "Reset design" so the look can be restored.
   */
  sourceStyle?: ResumeSourceStyle | undefined;
}

/** Fonts, sizes, colours and layout read off the file a résumé was uploaded from. */
export interface ResumeSourceStyle {
  /** Family names as written in the file, e.g. "Calibri", "Times New Roman". */
  bodyFont?: string | undefined;
  bodyFamily?: ResumeFontFamily | undefined;
  /** Point sizes. */
  bodySize?: number | undefined;
  headingFont?: string | undefined;
  headingFamily?: ResumeFontFamily | undefined;
  headingSize?: number | undefined;
  headingCase?: 'upper' | 'title' | 'asis' | undefined;
  headingBold?: boolean | undefined;
  headingColor?: string | undefined;
  /** A horizontal rule runs with each section heading. */
  headingRule?: boolean | undefined;
  nameFont?: string | undefined;
  nameFamily?: ResumeFontFamily | undefined;
  nameSize?: number | undefined;
  nameColor?: string | undefined;
  nameCase?: 'upper' | 'asis' | undefined;
  textColor?: string | undefined;
  /** Muted colour of dates and companies, when distinct from the body. */
  metaColor?: string | undefined;
  dateAlign?: 'right' | 'inline' | undefined;
  bulletGlyph?: string | undefined;
  contactSeparator?: string | undefined;
  headerAlign?: ResumeTextAlignment | undefined;
  marginInches?: number | undefined;
  /** Baseline gap over body size. */
  lineSpacing?: number | undefined;
  columns?: number | undefined;
  /** Contact items in the order the file printed them. */
  contactOrder?: ('email' | 'phone' | 'location' | 'links')[] | undefined;
  /** Dates and companies set in italics. */
  metaItalic?: boolean | undefined;
  /** The name repeats at the top of later pages. */
  runningHeader?: boolean | undefined;
  pageNumbers?: boolean | undefined;
}

/**
 * Something on the résumé a general reader would not know: what it is, and what
 * to ask someone who says they used it. Written once, when the file is read.
 */
export interface ResumeTerm {
  term: string;
  what: string;
  ask: string[];
}

export interface ResumeMapping {
  contact: ResumeContact;
  summary: string;
  skills: ResumeSkill[];
  experience: ResumeExperience[];
  projects: ResumeProject[];
  education: ResumeEducation[];
  certifications: ResumeCertificationEntry[];
  /** Optional extended sections (absent on legacy résumés). */
  awards?: string[];
  publications?: string[];
  languages?: string[];
  glossary?: ResumeTerm[] | undefined;
  /** Which visual template renders this résumé (presentation only). */
  templateId?: string | undefined;
  /** Extensible visual metadata consumed by both the live canvas and exports. */
  presentation?: ResumePresentation | undefined;
}
