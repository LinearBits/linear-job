import type { TemplateValues, TemplateVariable } from '@linearbits/shared/templates';
import { TemplateEditorDialog } from '@linearbits/shared/templates/ui';
import type { JobTemplate, TemplateFamily, WritingPayload } from './jobTemplates';
import { STANDARD_VARIABLES } from './templateVariables';
import { WRITING_CATEGORIES, WRITING_PARTS, type WritingLibrary } from './useWritingLibrary';

export interface TemplateSeed {
  /** Set to change one of the person's own templates. */
  readonly editing?: JobTemplate | undefined;
  readonly title?: string | undefined;
  readonly family?: TemplateFamily | undefined;
  readonly payload?: Partial<WritingPayload> | undefined;
  readonly variables?: readonly TemplateVariable[] | undefined;
  readonly basedOn?: string | undefined;
  /** Words the screen knows, so the company, the role and the names become variables. */
  readonly known?: TemplateValues | undefined;
}

/** Write a template, change one, or keep finished text as one, in the shared writing library. */
export function SaveTemplateDialog({
  seed,
  library,
  onClose,
  onSaved,
}: {
  readonly seed: TemplateSeed;
  readonly library: WritingLibrary;
  readonly onClose: () => void;
  readonly onSaved?: ((template: JobTemplate) => void) | undefined;
}) {
  const { editing } = seed;
  const payload = editing?.payload ?? { subject: '', body: '', ...seed.payload };
  const isNew = !editing && !payload.body.trim();
  return (
    // React events leave a portal upwards: without this, saving a template would
    // also submit the message or letter form it was opened from.
    <div className="contents" onSubmit={(event) => event.stopPropagation()}>
      <TemplateEditorDialog
        open
        onClose={onClose}
        heading={editing ? 'Edit template' : isNew ? 'New template' : 'Save as template'}
        parts={WRITING_PARTS}
        categories={WRITING_CATEGORIES}
        suggestedVariables={STANDARD_VARIABLES}
        known={seed.known}
        initial={{
          ...(editing ? { id: editing.id } : {}),
          title: editing?.title ?? seed.title ?? '',
          description: editing?.description,
          category: editing?.family ?? seed.family ?? 'follow_up',
          payload: { ...payload },
          variables: editing?.variables ?? seed.variables,
        }}
        onSave={(result) => {
          const saved = library.save(result, {
            id: editing?.id,
            basedOn: editing ? editing.basedOn : seed.basedOn,
          });
          onSaved?.(saved);
        }}
      />
    </div>
  );
}
