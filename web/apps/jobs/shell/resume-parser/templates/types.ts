import type { ParsedResume } from '../lib/types';

export const RESUME_WIDGET_IDS = [
  'contact',
  'summary',
  'skills',
  'experience',
  'education',
  'projects',
  'certifications',
  'awards',
  'publications',
  'languages',
] as const;

export type ResumeWidgetId = (typeof RESUME_WIDGET_IDS)[number];

export type ResumeContentBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'entries'; entries: ResumeEntry[] };

export interface ResumeEntry {
  title: string;
  subtitle?: string;
  meta?: string;
  details: string[];
}

export interface ResumeWidget {
  id: ResumeWidgetId;
  label: string;
  empty: boolean;
  blocks: ResumeContentBlock[];
}

export interface ResumeWidgetDefinition<Id extends ResumeWidgetId = ResumeWidgetId> {
  id: Id;
  label: string;
  build: (resume: ParsedResume) => ResumeContentBlock[];
}

export type TemplateCategory = 'professional' | 'creative' | 'technical' | 'compact' | 'classic';

type TemplateFormat = 'resume' | 'cv';

type TemplateLayout = 'split' | 'stacked' | 'centered' | 'sidebar';

export interface ResumeTemplate {
  id: string;
  name: string;
  category: TemplateCategory;
  format: TemplateFormat;
  layout: TemplateLayout;
  description: string;
  bestFor: string;
  tags: string[];
  order: ResumeWidgetId[];
  theme: {
    accent: string;
    ink: string;
    muted: string;
    paper: string;
    headingFont: string;
    bodyFont: string;
    density: 'airy' | 'balanced' | 'compact';
  };
}

export interface ExpandedResumeTemplate {
  template: ResumeTemplate;
  resume: ParsedResume;
  widgets: ResumeWidget[];
}
