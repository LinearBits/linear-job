import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftIcon, LayoutTemplateIcon } from 'lucide-react';
import type { TemplateValues } from '@linearbits/shared/templates';
import { TemplateGallery } from '@linearbits/shared/templates/ui';
import { PipelineDialog, PipelineDialogCancel } from '@jobs/shell/pipeline/PipelineDialog';
import { APPLY_BTN_PRIMARY, APPLY_BTN_SECONDARY } from '../applyUi';
import {
  TEMPLATE_KIND_LABELS,
  type JobTemplate,
  type WritingChannel,
  type WritingPayload,
} from './jobTemplates';
import { channelTemplates } from './quickFill';
import { SaveTemplateDialog, type TemplateSeed } from './SaveTemplateDialog';
import { useTemplateProfile } from './useTemplateProfile';
import { useWritingDraft } from './useWritingDraft';
import { WRITING_CATEGORIES, type WritingLibrary } from './useWritingLibrary';
import { profileValues } from './writingContext';
import { WritingEditor, type WritingView } from './WritingEditor';

const FAMILIES: Readonly<Record<WritingChannel, readonly string[]>> = {
  reply: ['follow_up', 'interview', 'offer', 'networking'],
  email: ['follow_up', 'interview', 'offer', 'networking', 'current_job'],
  outreach: ['networking', 'follow_up'],
};

/**
 * Pick a template, fill it in, and put it into the message being written. It
 * sits on the page itself, so Enter in a field cannot send the form around it.
 */
export function WritingPickerDialog({
  channel,
  stage,
  known,
  contextLabel,
  withSubject,
  library,
  initialId = null,
  onInsert,
  onClose,
}: {
  readonly channel: WritingChannel;
  readonly stage?: string | undefined;
  readonly known: TemplateValues;
  readonly contextLabel: string;
  readonly withSubject: boolean;
  readonly library: WritingLibrary;
  readonly initialId?: string | null | undefined;
  readonly onInsert: (text: WritingPayload) => void;
  readonly onClose: () => void;
}) {
  const [templateId, setTemplateId] = useState(initialId);
  const [view, setView] = useState<WritingView>('preview');
  const [seed, setSeed] = useState<TemplateSeed | null>(null);
  const profile = useTemplateProfile();
  const ownValues = useMemo(() => profileValues(profile), [profile]);
  const found = library.find(templateId);
  const template = useMemo(
    () =>
      found && !withSubject ? { ...found, payload: { ...found.payload, subject: '' } } : found,
    [found, withSubject],
  );
  const draft = useWritingDraft(template, {
    context: known,
    profile: ownValues,
    salary: profile.salary,
    remembered: library.answers,
  });
  const templates = useMemo(
    () => channelTemplates(library, channel, stage),
    [channel, library, stage],
  );
  const left = draft.gaps.length;

  const insert = () => {
    if (!template) return;
    library.used(template, draft.values);
    onInsert(draft.text);
    onClose();
  };

  return createPortal(
    <PipelineDialog
      title={template ? template.title : 'Templates'}
      description={
        template
          ? (template.when ?? template.description)
          : 'Pick one, fill in what changes, and add it to your message.'
      }
      icon={LayoutTemplateIcon}
      hue="indigo"
      onClose={onClose}
      dirty={Boolean(template) && draft.touched}
      discardBody="This text has not been added to your message."
      className="max-w-4xl"
    >
      {template ? (
        <>
          <WritingEditor
            key={template.id}
            draft={draft}
            view={view}
            onViewChange={setView}
            hasSubject={withSubject && Boolean(template.payload.subject)}
            isEmail={false}
            limit={template.limit}
            contextLabel={contextLabel}
          />
          <div className="jobs-dialog__foot !justify-between">
            <button
              type="button"
              tabIndex={0}
              className={APPLY_BTN_SECONDARY}
              onClick={() => {
                setView('preview');
                setTemplateId(null);
              }}
            >
              <ArrowLeftIcon className="size-3.5 rtl:rotate-180" aria-hidden />
              All templates
            </button>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span role="status" className="text-[12px] text-ink3">
                {left > 0 ? 'You can also finish the gaps in your message.' : ''}
              </span>
              <PipelineDialogCancel />
              <button type="button" tabIndex={0} className={APPLY_BTN_PRIMARY} onClick={insert}>
                Add to message
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="jobs-dialog__body">
          <TemplateGallery<JobTemplate>
            templates={templates}
            onPick={(picked) => setTemplateId(picked.id)}
            categories={WRITING_CATEGORIES.filter((item) => FAMILIES[channel].includes(item.id))}
            savedIds={library.savedIds}
            stars={library.stars}
            recent={library.recent}
            onStar={library.star}
            onDuplicate={(picked) => library.duplicate(picked)}
            onEdit={(editing) => setSeed({ editing })}
            onDelete={library.remove}
            onCreate={() => setSeed({ known })}
            renderMeta={(item) => TEMPLATE_KIND_LABELS[item.kind]}
            searchPlaceholder="Thank you, salary, referral…"
          />
        </div>
      )}
      {seed ? (
        <SaveTemplateDialog
          seed={seed}
          library={library}
          onClose={() => setSeed(null)}
          onSaved={(saved) => {
            if (!seed.editing) setTemplateId(saved.id);
          }}
        />
      ) : null}
    </PipelineDialog>,
    document.body,
  );
}
