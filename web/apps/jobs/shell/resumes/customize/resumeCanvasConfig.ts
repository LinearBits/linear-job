import type {
  ResumeFontFamily,
  ResumeHeadingStyle,
  ResumeLineHeight,
  ResumePageMargin,
  ResumePresentation,
  ResumeSectionSpacing,
  ResumeSkillLayout,
} from '../data/resumesApi';

export const RESUME_COLOR_PRESETS = [
  { id: 'ink', label: 'Executive ink', accentColor: '#1f2937', textColor: '#111827' },
  { id: 'indigo', label: 'Product indigo', accentColor: '#4338ca', textColor: '#111827' },
  { id: 'blue', label: 'Confident blue', accentColor: '#1d4ed8', textColor: '#172033' },
  { id: 'teal', label: 'Modern teal', accentColor: '#0f766e', textColor: '#15201f' },
  { id: 'burgundy', label: 'Editorial burgundy', accentColor: '#9f1239', textColor: '#24161a' },
  { id: 'plum', label: 'Creative plum', accentColor: '#7e22ce', textColor: '#211827' },
] as const;

export const RESUME_SKILL_LAYOUT_OPTIONS: readonly {
  value: ResumeSkillLayout;
  label: string;
}[] = [
  { value: 'inline', label: 'Inline' },
  { value: 'chips', label: 'Chips' },
  { value: 'grouped', label: 'Grouped' },
];

export const RESUME_FONT_OPTIONS: readonly {
  value: ResumeFontFamily;
  label: string;
  description: string;
}[] = [
  { value: 'serif', label: 'Editorial', description: 'Traditional and authoritative' },
  { value: 'sans', label: 'Modern', description: 'Clean and highly scannable' },
  { value: 'mono', label: 'Technical', description: 'Precise and distinctive' },
];

export const RESUME_LINE_HEIGHT_OPTIONS: readonly {
  value: ResumeLineHeight;
  label: string;
}[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'relaxed', label: 'Relaxed' },
];

export const RESUME_MARGIN_OPTIONS: readonly {
  value: ResumePageMargin;
  label: string;
}[] = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'standard', label: 'Standard' },
  { value: 'wide', label: 'Wide' },
];

export const RESUME_SECTION_SPACING_OPTIONS: readonly {
  value: ResumeSectionSpacing;
  label: string;
}[] = [
  { value: 'tight', label: 'Tight' },
  { value: 'standard', label: 'Standard' },
  { value: 'airy', label: 'Airy' },
];

export const RESUME_HEADING_STYLE_OPTIONS: readonly {
  value: ResumeHeadingStyle;
  label: string;
}[] = [
  { value: 'rule', label: 'Rule' },
  { value: 'plain', label: 'Plain' },
  { value: 'accent', label: 'Accent' },
];

type DefaultedPresentationKey =
  | 'accentColor'
  | 'textColor'
  | 'fontFamily'
  | 'fontScale'
  | 'lineHeight'
  | 'pageMargin'
  | 'sectionSpacing'
  | 'headingStyle'
  | 'skillLayout';

export const DEFAULT_RESUME_PRESENTATION: {
  readonly [K in DefaultedPresentationKey]-?: NonNullable<ResumePresentation[K]>;
} = {
  accentColor: '#4338ca',
  textColor: '#111827',
  fontFamily: 'serif',
  fontScale: 1,
  lineHeight: 'comfortable',
  pageMargin: 'standard',
  sectionSpacing: 'standard',
  headingStyle: 'rule',
  skillLayout: 'inline',
};

export function clampResumeFontScale(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_RESUME_PRESENTATION.fontScale;
  return Math.min(1.2, Math.max(0.85, value));
}
