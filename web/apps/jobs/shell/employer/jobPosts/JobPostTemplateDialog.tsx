import { useId, useMemo, useState, type ReactNode } from 'react';
import { LayoutTemplateIcon } from 'lucide-react';
import { Btn } from '@linearbits/design/ui/formControls';
import { DialogFooter } from '@linearbits/design/ui/SectionedDialog';
import { JobsDialog } from '@jobs/shell/components/JobsDialog';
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
} from '@linearbits/shared/templates/ui';
import type { TemplateValues } from '@linearbits/shared/templates';
import { useTemplateGalleryActions, type TemplateLibraryView } from '@/lib/templates';
import type { EmployerJobInput } from '@jobs/platform/api/employerApi';
import { lastingAnswers } from '@jobs/shell/hub/templates/textTemplates';
import { WORK_MODE_LABELS } from '../employerJobsHelpers';
import {
  editedJobPost,
  fillJobPost,
  jobPostText,
  mergeJobPost,
  replacedFields,
  writtenFields,
} from './applyJobPost';
import { JOB_POST_CATEGORIES, LEVEL, type JobPostPayload, type JobPostTemplate } from './jobPost';

const TEXT_PARTS = [
  { key: 'title', label: 'Job title', placeholder: '{{level}} Backend Engineer' },
  { key: 'location', label: 'Location', placeholder: '{{location}}', optional: true },
  { key: 'seniority', label: 'Seniority', placeholder: 'Senior', optional: true },
  { key: 'skills', label: 'Skills', placeholder: 'Go, PostgreSQL, API design', optional: true },
  {
    key: 'benefits',
    label: 'Benefits',
    placeholder: 'Health insurance, Learning budget',
    optional: true,
  },
  {
    key: 'description',
    label: 'Description',
    multiline: true,
    placeholder: 'You will join {{team}} and…\n\nWhat you will do\n- ',
  },
  {
    key: 'questions',
    label: 'Screening questions, one per line',
    multiline: true,
    placeholder: 'When could you start?',
    optional: true,
  },
] as const;

const BLANK_POST: JobPostTemplate = { id: '', title: '', payload: {} };

/** Fill the variables with what the open post already says. */
function postContext(companyName: string, job: EmployerJobInput): TemplateValues {
  const level = LEVEL.options?.find((option) => option.value === job.seniority?.trim())?.value;
  return {
    company: companyName,
    ...(job.location?.trim() ? { location: job.location.trim() } : {}),
    ...(level ? { level } : {}),
    // An untouched post still says "remote" from the form's own default.
    ...(writtenFields(job).length > 0 ? { work_mode: job.workMode } : {}),
  };
}

function PreviewList({ label, items }: { readonly label: string; readonly items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="m-0 text-xs font-semibold text-ink2">{label}</h4>
      <ul className="m-0 mt-1 flex list-none flex-wrap gap-1 p-0">
        {items.map((item) => (
          <li
            key={item}
            className="rounded-full border border-edge bg-panel px-2 text-xs text-ink2"
          >
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Fill({
  template,
  editor,
  companyName,
  remembered,
  answers,
  question,
  onBack,
  onFill,
}: {
  readonly template: JobPostTemplate;
  readonly editor: EmployerJobInput;
  readonly companyName: string;
  readonly remembered: TemplateValues;
  readonly answers: TemplateAnswers;
  /** Takes the place of the buttons while closing asks. */
  readonly question: ReactNode;
  readonly onBack: () => void;
  readonly onFill: (next: EmployerJobInput, values: Readonly<Record<string, string>>) => void;
}) {
  const idPrefix = useId();
  const context = useMemo(() => postContext(companyName, editor), [companyName, editor]);
  const draft = useTemplateDraft<JobPostPayload>(template, { context, remembered, answers });
  const filled = fillJobPost(template.payload, draft.values, draft.variables);
  const written = writtenFields(editor).length > 0;
  const replaces = replacedFields(editor, filled);
  const picked = draft.resolved['work_mode']?.origin === 'typed' ? (['workMode'] as const) : [];
  const use = (mode: 'empty' | 'replace') =>
    onFill(mergeJobPost(editor, filled, mode, picked), draft.values);
  const facts = [
    filled.location,
    filled.workMode ? WORK_MODE_LABELS[filled.workMode] : '',
    filled.seniority,
    filled.industry,
  ].filter(Boolean);
  const focusField = (key: string) =>
    document.getElementById(templateFieldId(idPrefix, key))?.focus();

  return (
    <>
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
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
              Nothing to fill in. You can change every word in the editor.
            </p>
          )}
        </div>
        <section
          aria-label="Preview"
          className="flex min-w-0 flex-col gap-3 self-start rounded-[var(--radius)] border border-edge bg-panel2/50 p-3"
        >
          <div>
            <h3 className="m-0 text-sm font-semibold text-ink">
              {filled.title || 'No job title in this template'}
            </h3>
            {facts.length > 0 ? (
              <p className="m-0 mt-0.5 text-xs text-ink3">{facts.join(' · ')}</p>
            ) : null}
          </div>
          <TemplateText
            segments={draft.segments(template.payload.description ?? '')}
            onPickGap={focusField}
          />
          <PreviewList label="Skills" items={filled.skills ?? []} />
          <PreviewList label="Benefits" items={filled.benefits ?? []} />
          {filled.screeningQuestions?.length ? (
            <div>
              <h4 className="m-0 text-xs font-semibold text-ink2">Screening questions</h4>
              <ol className="m-0 mt-1 grid gap-1 ps-4 text-[13px] text-ink">
                {filled.screeningQuestions.map((item) => (
                  <li key={item.question}>{item.question}</li>
                ))}
              </ol>
            </div>
          ) : null}
        </section>
      </div>
      <DialogFooter>
        {question ?? (
          <>
            <p role="status" className="m-0 me-auto min-w-0 flex-1 basis-60 text-xs text-ink3">
              {written && replaces.length > 0
                ? `You already wrote the ${replaces.join(', ')}. “Fill the rest” keeps your words.`
                : draft.unfinished.length > 0
                  ? `${draft.unfinished.length} left to fill in. You can finish in the editor.`
                  : 'Pay is never filled in for you. Add it in the editor.'}
            </p>
            <Btn variant="quiet" onClick={onBack}>
              Back
            </Btn>
            {written ? (
              <>
                <Btn onClick={() => use('replace')}>Replace what I wrote</Btn>
                <Btn variant="primary" onClick={() => use('empty')}>
                  Fill the rest
                </Btn>
              </>
            ) : (
              <Btn variant="primary" onClick={() => use('empty')}>
                Use this post
              </Btn>
            )}
          </>
        )}
      </DialogFooter>
    </>
  );
}

type View =
  | { readonly kind: 'gallery' }
  | { readonly kind: 'fill'; readonly template: JobPostTemplate }
  | { readonly kind: 'edit'; readonly template: JobPostTemplate };

/** Search job posts, see one filled in, then put it in the editor. */
export function JobPostTemplateDialog({
  view,
  startId,
  editor,
  companyName,
  onFill,
  onClose,
}: {
  readonly view: TemplateLibraryView<JobPostPayload>;
  /** Opens on this template instead of the gallery. */
  readonly startId?: string | undefined;
  readonly editor: EmployerJobInput;
  readonly companyName: string;
  readonly onFill: (next: EmployerJobInput, template: JobPostTemplate) => void;
  readonly onClose: () => void;
}) {
  const gallery = useTemplateGalleryActions(view);
  const [screen, setScreen] = useState<View>(() => {
    const start = view.templates.find((template) => template.id === startId);
    return start ? { kind: 'fill', template: start } : { kind: 'gallery' };
  });
  const toGallery = () => setScreen({ kind: 'gallery' });
  const answers = useTemplateAnswers();
  const { leave, question } = useLeaveTemplate(answers.answered, onClose);

  if (screen.kind === 'edit') {
    const { template } = screen;
    return (
      <TemplateEditorDialog
        open
        onClose={toGallery}
        onSave={(result) => {
          view.library.save<JobPostPayload>({
            ...(template.id ? { id: template.id } : {}),
            ...editedJobPost(template, result, result.variables),
          });
        }}
        parts={TEXT_PARTS}
        initial={{ ...template, payload: jobPostText(template.payload) }}
        known={{ company: companyName }}
        suggestedVariables={template.variables}
        categories={JOB_POST_CATEGORIES}
        heading={template.id ? 'Edit job post template' : 'New job post template'}
      />
    );
  }

  return (
    <JobsDialog
      open
      onClose={leave}
      size="xlarge"
      hue="orange"
      icon={LayoutTemplateIcon}
      title={screen.kind === 'fill' ? screen.template.title : 'Job post templates'}
      subtitle={
        screen.kind === 'fill'
          ? (screen.template.when ?? 'One of your templates')
          : 'Pick a role to see the whole post before you use it.'
      }
      padded={false}
      footer={question && screen.kind === 'gallery' ? question : undefined}
    >
      {screen.kind === 'fill' ? (
        <Fill
          key={screen.template.id}
          template={screen.template}
          editor={editor}
          companyName={companyName}
          remembered={view.answers}
          answers={answers}
          question={question}
          onBack={toGallery}
          onFill={(next, values) => {
            view.library.markUsed(screen.template.id, lastingAnswers(screen.template, values));
            onFill(next, screen.template);
            onClose();
          }}
        />
      ) : (
        <div className="jobs-dialog__body min-h-0 flex-1 overflow-y-auto">
          <TemplateGallery
            {...gallery}
            categories={JOB_POST_CATEGORIES}
            searchPlaceholder="Search roles or skills"
            onPick={(template) => setScreen({ kind: 'fill', template })}
            onEdit={(template) => setScreen({ kind: 'edit', template })}
            onCreate={() => setScreen({ kind: 'edit', template: BLANK_POST })}
            renderMeta={(template) => template.payload.skills?.slice(0, 3).join(', ')}
          />
        </div>
      )}
    </JobsDialog>
  );
}
