import { useMemo, useState, type ReactNode } from 'react';
import type { TemplateValues } from '@linearbits/shared/templates';
import type { StarterPickerItem } from '../StarterPicker';
import type { JobTemplate, TemplateFamily } from './jobTemplates';
import { quickFill } from './quickFill';
import { SaveTemplateDialog, type TemplateSeed } from './SaveTemplateDialog';
import { useWritingLibrary } from './useWritingLibrary';

export const OWN_CATEGORY = { id: 'own', label: 'Yours' } as const;

export interface OwnTexts {
  /** The person's own letters or answers, for the Samples list. */
  readonly items: readonly StarterPickerItem[];
  use(id: string): { readonly template: JobTemplate; readonly text: string } | null;
  /** Keep what is written now as a template. */
  keep(text: string, title?: string): void;
  /** Render this once; it is empty until `keep` is called. */
  readonly dialog: ReactNode;
}

/** A person's own letter or answer templates, and the way to add one from a composer. */
export function useOwnTexts(
  family: Extract<TemplateFamily, 'cover_letter' | 'answer'>,
  known: TemplateValues,
): OwnTexts {
  const library = useWritingLibrary();
  const [seed, setSeed] = useState<TemplateSeed | null>(null);
  const items = useMemo(
    () =>
      library.saved
        .filter((template) => template.family === family)
        .map((template) => ({
          id: template.id,
          category: OWN_CATEGORY.id,
          title: template.title,
          subtitle: OWN_CATEGORY.label,
          preview: template.payload.body,
        })),
    [family, library.saved],
  );
  return {
    items,
    use: (id) => {
      const template = library.saved.find((item) => item.id === id);
      if (!template) return null;
      library.used(template);
      return { template, text: quickFill(template, known).payload.body };
    },
    keep: (text, title) => setSeed({ family, title, known, payload: { body: text } }),
    dialog: seed ? (
      <SaveTemplateDialog seed={seed} library={library} onClose={() => setSeed(null)} />
    ) : null,
  };
}
