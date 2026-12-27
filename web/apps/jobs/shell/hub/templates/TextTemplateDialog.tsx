import { useId, useMemo, useState, type ReactNode } from 'react';
import { Btn } from '@linearbits/design/ui/formControls';
import { DialogFooter, DialogHeader, SectionedDialog } from '@linearbits/design/ui/SectionedDialog';
import {
  templateVariables,
  type TemplateDefinition,
  type TemplateValues,
} from '@linearbits/shared/templates';
import {
  TemplateEditorDialog,
  TemplateFields,
  TemplateGallery,
  TemplateText,
  templateFieldId,
  useLeaveTemplate,
  useTemplateAnswers,
  useTemplateDraft,
  type TemplateAnswers,
  type TemplateEditorResult,
  type TemplateGalleryCategory,
} from '@linearbits/shared/templates/ui';
import { useTemplateGalleryActions, useTemplateLibrary } from '@/lib/templates';
import {
  addBelow,
  lastingAnswers,
  type TextTemplate,
  type TextTemplateBody,
} from './textTemplates';

export interface TextTemplateSource {
  /** Where the person's own templates are kept, such as `employer-replies`. */
  readonly surface: string;
  /** Pass a list made once, outside the component. */
  readonly templates: readonly TextTemplate[];
  readonly categories?: readonly TemplateGalleryCategory[] | undefined;
  /** What the screen knows about the open record and the writer. */
  readonly context?: TemplateValues | undefined;
  /** "reply", "note": what the text is. */
  readonly noun: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly maxLength: number;
  readonly editorPlaceholder?: string | undefined;
}

interface TextTemplateDialogProps extends TextTemplateSource {
  /** `save` opens straight on "Save as template" with the text in the box. */
  readonly start: 'gallery' | 'save';
  readonly onClose: () => void;
}

type View =
  | { readonly kind: 'gallery' }
  | { readonly kind: 'fill'; readonly template: TextTemplate }
  | { readonly kind: 'edit'; readonly template: TextTemplate }
  | { readonly kind: 'create' }
  | { readonly kind: 'save' };

function Fill({
  template,
  context,
  remembered,
  answers,
  question,
  noun,
  value,
  maxLength,
  onBack,
  onInsert,
}: Pick<TextTemplateDialogProps, 'context' | 'noun' | 'value' | 'maxLength'> & {
  readonly template: TextTemplate;
  readonly remembered: TemplateValues;
  readonly answers: TemplateAnswers;
  /** Takes the place of the buttons while closing asks. */
  readonly question: ReactNode;
  readonly onBack: () => void;
  readonly onInsert: (text: string, answers: Readonly<Record<string, string>>) => void;
}) {
  const idPrefix = useId();
  const draft = useTemplateDraft<TextTemplateBody>(template, { context, remembered, answers });
  const text = draft.render().body.trim();
  const written = value.trim() !== '';
  const added = addBelow(value, text);
  const tooLong = text.length > maxLength;
  const addTooLong = added.length > maxLength;
  const focusField = (key: string) =>
    document.getElementById(templateFieldId(idPrefix, key))?.focus();

  return (
    <>
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="min-w-0">
          {draft.variables.length > 0 ? (
            <TemplateFields
              variables={draft.variables}
              resolved={draft.resolved}
              onChange={draft.setValue}
              onReset={draft.resetValue}
              idPrefix={idPrefix}
            />
          ) : (
            <p className="m-0 text-[13px] text-ink2">
              Nothing to fill in. Change the words after you add it.
            </p>
          )}
        </div>
        <section aria-label="Preview" className="flex min-w-0 flex-col gap-2">
          <h3 className="m-0 text-[13px] font-semibold text-ink">Preview</h3>
          <div className="min-h-32 rounded-[var(--radius)] border border-edge bg-panel2/50 p-3">
            <TemplateText segments={draft.segments(template.payload.body)} onPickGap={focusField} />
          </div>
        </section>
      </div>
      <DialogFooter>
        {question ?? (
          <>
            <p role="status" className="m-0 me-auto text-[12px] text-ink3">
              {tooLong
                ? `This is longer than the ${maxLength.toLocaleString()} characters this ${noun} can hold.`
                : draft.unfinished.length > 0
                  ? `${draft.unfinished.length} left to fill in. You can also finish it in the ${noun}.`
                  : ''}
            </p>
            <Btn variant="quiet" onClick={onBack}>
              Back
            </Btn>
            {written ? (
              <>
                <Btn disabled={tooLong} onClick={() => onInsert(text, draft.values)}>
                  Replace my {noun}
                </Btn>
                <Btn
                  variant="primary"
                  disabled={addTooLong}
                  onClick={() => onInsert(added, draft.values)}
                >
                  Add below my {noun}
                </Btn>
              </>
            ) : (
              <Btn
                variant="primary"
                disabled={tooLong}
                onClick={() => onInsert(text, draft.values)}
              >
                Use template
              </Btn>
            )}
          </>
        )}
      </DialogFooter>
    </>
  );
}

/** Pick, fill in, write or keep templates for one text box. */
export function TextTemplateDialog({
  surface,
  templates,
  categories,
  context,
  noun,
  value,
  onChange,
  maxLength,
  editorPlaceholder,
  start,
  onClose,
}: TextTemplateDialogProps) {
  const titleId = useId();
  const view = useTemplateLibrary<TextTemplateBody>('jobs', surface, templates);
  const gallery = useTemplateGalleryActions(view);
  const [screen, setScreen] = useState<View>({ kind: start });
  const given = useTemplateAnswers();
  const { leave, question } = useLeaveTemplate(given.answered, onClose);
  /** Variables this screen can fill by itself, offered first while writing a template. */
  const filledHere = useMemo(() => {
    const byKey = new Map(
      templates.flatMap((template) => templateVariables(template)).map((item) => [item.key, item]),
    );
    return [...byKey.values()].filter((item) =>
      [item.key, ...(item.sources ?? [])].some((key) => context?.[key]),
    );
  }, [context, templates]);

  const insert = (
    template: TemplateDefinition<TextTemplateBody>,
    text: string,
    answers: Readonly<Record<string, string>>,
  ) => {
    view.library.markUsed(template.id, lastingAnswers(template, answers));
    onChange(text);
    onClose();
  };
  const pick = (template: TextTemplate) => {
    const { body } = template.payload;
    const plain = templateVariables(template).length === 0;
    if (plain && !value.trim() && body.length <= maxLength) insert(template, body.trim(), {});
    else setScreen({ kind: 'fill', template });
  };
  const keep = (result: TemplateEditorResult, existing?: TextTemplate) => {
    view.library.save<TextTemplateBody>({
      ...result,
      ...(existing ? { id: existing.id } : {}),
      payload: { body: (result.payload['body'] ?? '').trim() },
    });
  };

  if (screen.kind === 'edit' || screen.kind === 'create' || screen.kind === 'save') {
    const existing = screen.kind === 'edit' ? screen.template : undefined;
    return (
      <TemplateEditorDialog
        open
        onClose={() => (screen.kind === 'save' ? onClose() : setScreen({ kind: 'gallery' }))}
        onSave={(result) => keep(result, existing)}
        parts={[
          {
            key: 'body',
            label: `Your ${noun}`,
            multiline: true,
            placeholder: editorPlaceholder ?? 'Hi {{name}}, thanks for your time today.',
          },
        ]}
        initial={
          existing
            ? { ...existing, payload: { body: existing.payload.body } }
            : { payload: { body: screen.kind === 'save' ? value.trim() : '' } }
        }
        known={context}
        suggestedVariables={filledHere}
        categories={categories}
        heading={
          existing ? 'Edit template' : screen.kind === 'save' ? 'Save as template' : 'New template'
        }
      />
    );
  }

  return (
    <SectionedDialog open onClose={leave} size="xlarge" labelledBy={titleId}>
      <DialogHeader
        id={titleId}
        title={screen.kind === 'fill' ? screen.template.title : `Templates for your ${noun}`}
        description={
          screen.kind === 'fill'
            ? (screen.template.when ?? screen.template.description)
            : 'Pick one to see it filled in before you use it.'
        }
        onClose={leave}
      />
      {screen.kind === 'fill' ? (
        <Fill
          key={screen.template.id}
          template={screen.template}
          context={context}
          remembered={view.answers}
          answers={given}
          question={question}
          noun={noun}
          value={value}
          maxLength={maxLength}
          onBack={() => setScreen({ kind: 'gallery' })}
          onInsert={(text, answers) => insert(screen.template, text, answers)}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <TemplateGallery
            {...gallery}
            categories={categories}
            onPick={pick}
            onEdit={(template) => setScreen({ kind: 'edit', template })}
            onCreate={() => setScreen({ kind: 'create' })}
          />
        </div>
      )}
      {question && screen.kind === 'gallery' ? <DialogFooter>{question}</DialogFooter> : null}
    </SectionedDialog>
  );
}
