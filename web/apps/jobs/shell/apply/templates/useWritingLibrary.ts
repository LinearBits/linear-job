import { useMemo } from 'react';
import type { TemplateDefinition } from '@linearbits/shared/templates';
import type { TemplateTextPart, TemplateEditorResult } from '@linearbits/shared/templates/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { useTemplateLibrary } from '@/lib/templates';
import {
  JOB_TEMPLATES,
  TEMPLATE_FAMILIES,
  builtInTemplate,
  familyLabel,
  type JobTemplate,
  type TemplateFamily,
  type TemplateKind,
  type WritingPayload,
} from './jobTemplates';

const FAMILY_IDS = new Set<string>(TEMPLATE_FAMILIES.map((family) => family.id));

const FAMILY_KIND: Partial<Readonly<Record<TemplateFamily, TemplateKind>>> = {
  cover_letter: 'document',
  answer: 'answer',
  resume: 'snippet',
};

const isPart = (value: unknown): value is string => typeof value === 'string';

/** A saved template as the library shows it. The rest of what it needs comes from its family. */
export function ownTemplate(
  saved: TemplateDefinition<Partial<WritingPayload>> & { readonly basedOn?: string | undefined },
): JobTemplate {
  const base = saved.basedOn ? builtInTemplate(saved.basedOn) : undefined;
  const family =
    saved.category && FAMILY_IDS.has(saved.category)
      ? (saved.category as TemplateFamily)
      : (base?.family ?? 'follow_up');
  const subject = isPart(saved.payload?.subject) ? saved.payload.subject : '';
  const body = isPart(saved.payload?.body) ? saved.payload.body : '';
  const sameFamily = base?.family === family ? base : undefined;
  return {
    ...saved,
    family,
    category: family,
    kind: FAMILY_KIND[family] ?? (subject ? 'email' : (sameFamily?.kind ?? 'message')),
    title: saved.title,
    description: saved.description ?? '',
    group: 'Yours',
    tags: ['Yours', familyLabel(family)],
    payload: { subject, body },
    own: true,
    basedOn: saved.basedOn,
    ...(sameFamily?.limit !== undefined ? { limit: sameFamily.limit } : {}),
    ...(sameFamily?.stages ? { stages: sameFamily.stages } : {}),
    ...(sameFamily?.answerCategory ? { answerCategory: sameFamily.answerCategory } : {}),
    ...(sameFamily?.tone ? { tone: sameFamily.tone } : {}),
  };
}

export const WRITING_PARTS: readonly TemplateTextPart[] = [
  {
    key: 'subject',
    label: 'Subject',
    optional: true,
    placeholder: 'Following up on my {{role}} application',
  },
  {
    key: 'body',
    label: 'Text',
    multiline: true,
    placeholder: 'Hi {{contact}}, …',
  },
];

export const WRITING_CATEGORIES = TEMPLATE_FAMILIES.map(({ id, label }) => ({ id, label }));

export interface WritingLibrary {
  /** The person's own templates first, then the built-in ones. */
  readonly templates: readonly JobTemplate[];
  readonly saved: readonly JobTemplate[];
  readonly savedIds: ReadonlySet<string>;
  readonly stars: ReadonlySet<string>;
  readonly recent: readonly string[];
  readonly answers: Readonly<Record<string, string>>;
  find(id: string | null | undefined): JobTemplate | undefined;
  star(template: JobTemplate, on: boolean): void;
  /** Throws an `Error` with words for the person, which the save dialog shows. */
  save(result: TemplateEditorResult, from?: SaveSource): JobTemplate;
  duplicate(template: JobTemplate): JobTemplate | null;
  remove(template: JobTemplate): void;
  used(template: JobTemplate, values?: Readonly<Record<string, string>>): void;
}

export interface SaveSource {
  /** Replace this template instead of adding one. */
  readonly id?: string | undefined;
  readonly basedOn?: string | undefined;
}

/** Every writing template in Jobs, built in and the person's own, for every screen that writes. */
export function useWritingLibrary(): WritingLibrary {
  const { push } = useToast();
  const view = useTemplateLibrary<WritingPayload>('jobs', 'writing', JOB_TEMPLATES);
  return useMemo(() => {
    const saved = view.saved.map(ownTemplate);
    const templates = [...saved, ...JOB_TEMPLATES];
    const byId = new Map(templates.map((template) => [template.id, template]));
    const save: WritingLibrary['save'] = (result, { id, basedOn } = {}) => {
      const { subject = '', body = '' } = result.payload;
      const kept = view.library.save<WritingPayload>({
        ...(id ? { id } : {}),
        ...(basedOn ? { basedOn } : {}),
        title: result.title,
        description: result.description,
        category: result.category,
        payload: { subject, body },
        variables: result.variables,
      });
      push(id ? `Saved “${kept.title}”` : `Saved “${kept.title}” to your templates`, 'good');
      return ownTemplate(kept);
    };
    return {
      templates,
      saved,
      savedIds: new Set(saved.map((template) => template.id)),
      stars: view.stars,
      recent: view.recent,
      answers: view.answers,
      find: (id) => (id ? byId.get(id) : undefined),
      star: (template, on) => view.library.setStar(template.id, on),
      save,
      duplicate: (template) => {
        try {
          return save(
            {
              title: template.title,
              description: template.description,
              category: template.family,
              payload: { ...template.payload },
              variables: template.variables ?? [],
            },
            { basedOn: template.own ? template.basedOn : template.id },
          );
        } catch (reason) {
          push(
            reason instanceof Error ? reason.message : 'Could not save the template. Try again.',
            'bad',
          );
          return null;
        }
      },
      remove: (template) => {
        const undo = view.library.remove(template.id);
        push(`Deleted “${template.title}”`, 'info', { label: 'Undo', onClick: undo });
      },
      // Only the writer's own lasting facts are kept, never who the text was for.
      used: (template, values = {}) =>
        view.library.markUsed(
          template.id,
          Object.fromEntries(
            (template.variables ?? [])
              .filter((variable) => variable.remember)
              .map((variable) => [variable.key, values[variable.key]]),
          ),
        ),
    };
  }, [push, view]);
}
