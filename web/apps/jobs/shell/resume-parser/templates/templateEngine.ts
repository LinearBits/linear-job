import { formatDateRange } from '../lib/resumeUtils';
import type { ParsedResume } from '../lib/types';
import { getResumeTemplate } from './catalog';
import type {
  ExpandedResumeTemplate,
  ResumeContentBlock,
  ResumeEntry,
  ResumeTemplate,
  ResumeWidget,
  ResumeWidgetDefinition,
  ResumeWidgetId,
} from './types';

function compact(values: Array<string | undefined>): string[] {
  return values.map((value) => value?.trim()).filter((value): value is string => Boolean(value));
}

function entriesBlock(entries: ResumeEntry[]): ResumeContentBlock[] {
  return entries.length ? [{ kind: 'entries', entries }] : [];
}

const DEFAULT_WIDGET_DEFINITIONS: readonly ResumeWidgetDefinition[] = [
  {
    id: 'contact',
    label: 'Contact',
    build: (resume) => {
      const lines = compact([
        resume.headline,
        [resume.email, resume.phone, resume.location].filter(Boolean).join(' · '),
        resume.links.join(' · '),
      ]);
      return lines.length ? [{ kind: 'list', items: lines }] : [];
    },
  },
  {
    id: 'summary',
    label: 'Summary',
    build: (resume) => (resume.summary ? [{ kind: 'paragraph', text: resume.summary }] : []),
  },
  {
    id: 'skills',
    label: 'Skills',
    build: (resume) => (resume.skills.length ? [{ kind: 'list', items: [...resume.skills] }] : []),
  },
  {
    id: 'experience',
    label: 'Experience',
    build: (resume) =>
      entriesBlock(
        resume.experience.map((item) => ({
          title: item.role,
          subtitle: [item.company, item.location].filter(Boolean).join(' · '),
          meta: formatDateRange(item.startDate, item.endDate, item.current),
          details: [...item.highlights],
        })),
      ),
  },
  {
    id: 'education',
    label: 'Education',
    build: (resume) =>
      entriesBlock(
        resume.education.map((item) => ({
          title: item.institution,
          subtitle: [item.degree, item.field].filter(Boolean).join(', '),
          meta: formatDateRange(item.startDate, item.endDate),
          details: [],
        })),
      ),
  },
  {
    id: 'projects',
    label: 'Projects',
    build: (resume) =>
      entriesBlock(
        resume.projects.map((item) => ({
          title: item.name,
          subtitle: item.technologies.join(' · '),
          meta: item.link,
          details: compact([item.description]),
        })),
      ),
  },
  {
    id: 'certifications',
    label: 'Certifications',
    build: (resume) =>
      resume.certifications.length ? [{ kind: 'list', items: [...resume.certifications] }] : [],
  },
  {
    id: 'awards',
    label: 'Awards',
    build: (resume) => (resume.awards?.length ? [{ kind: 'list', items: [...resume.awards] }] : []),
  },
  {
    id: 'publications',
    label: 'Publications',
    build: (resume) =>
      resume.publications?.length ? [{ kind: 'list', items: [...resume.publications] }] : [],
  },
  {
    id: 'languages',
    label: 'Languages',
    build: (resume) =>
      resume.languages.length ? [{ kind: 'list', items: [...resume.languages] }] : [],
  },
];

class ResumeTemplateEngine {
  private readonly definitions: Map<ResumeWidgetId, ResumeWidgetDefinition>;

  constructor(definitions: readonly ResumeWidgetDefinition[] = DEFAULT_WIDGET_DEFINITIONS) {
    this.definitions = new Map(definitions.map((definition) => [definition.id, definition]));
  }

  expand(
    resume: ParsedResume,
    template: ResumeTemplate | string,
    selectedWidgetIds?: readonly ResumeWidgetId[],
  ): ExpandedResumeTemplate {
    const resolvedTemplate = typeof template === 'string' ? getResumeTemplate(template) : template;
    const selected = new Set(selectedWidgetIds ?? resolvedTemplate.order);
    const widgets = resolvedTemplate.order.flatMap((id): ResumeWidget[] => {
      if (!selected.has(id)) return [];
      const definition = this.definitions.get(id);
      if (!definition) return [];
      const blocks = definition.build(resume);
      return [{ id, label: definition.label, empty: blocks.length === 0, blocks }];
    });
    return { template: resolvedTemplate, resume, widgets };
  }
}

export const resumeTemplateEngine = new ResumeTemplateEngine();
