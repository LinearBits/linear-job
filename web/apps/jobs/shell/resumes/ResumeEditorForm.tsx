import { useId } from 'react';
import { Trash2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { chromeText } from '@/shell/chromeUi';
import { ParseReviewNotice } from './ParseReviewNotice';
import {
  CertificationsSection,
  EDITOR_REMOVE_CLS,
  EDITOR_SECTION_CLS,
  EducationSection,
  ExperienceSection,
  ProjectsSection,
} from './ResumeEditorEntries';
import {
  ContactFields,
  SectionHead,
  StringListSection,
  TagListInput,
} from './ResumeEditorFormParts';
import {
  fieldColLabelCls,
  RESUME_EDITOR_INPUT_CLS as inputCls,
  skillTagsDisplayValue,
} from './resumeEditorHelpers';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import {
  SUMMARY_CATEGORIES,
  SUMMARY_MAX_LENGTH,
  SUMMARY_TEMPLATES,
} from './customize/resumeSnippets';
import type { ResumeEditorState } from './useResumeEditorState';

export function ResumeEditorForm({
  state,
  reviewOpen,
  onReviewOpenChange,
}: {
  state: ResumeEditorState;
  reviewOpen: boolean;
  onReviewOpenChange: (open: boolean) => void;
}) {
  const summaryHeadingId = useId();
  const {
    resume,
    readOnly,
    mapping,
    setMapping,
    editorFormRef,
    focusParseField,
    updateSkill,
    addSkill,
    removeSkill,
  } = state;

  return (
    <div ref={editorFormRef} className="resume-editor-form flex min-w-0 flex-col gap-2">
      {!readOnly ? (
        <ParseReviewNotice
          resume={resume}
          mapping={mapping}
          onFocusField={focusParseField}
          open={reviewOpen}
          onOpenChange={onReviewOpenChange}
        />
      ) : null}

      <section
        data-resume-section="summary"
        data-rail-section="summary"
        tabIndex={-1}
        className={EDITOR_SECTION_CLS}
      >
        <h3 id={summaryHeadingId} className="resume-editor-section__title text-ink mb-1.5">
          Summary
        </h3>
        <textarea
          data-resume-field="summary"
          aria-labelledby={summaryHeadingId}
          value={mapping.summary}
          onChange={(e) => setMapping({ ...mapping, summary: e.target.value })}
          disabled={readOnly}
          rows={3}
          placeholder="Two or three lines on what you do and what you’re known for"
          className={cn('resize-y', inputCls, chromeText.base)}
        />
        {!readOnly ? (
          <TextTemplateTools
            className="mt-1.5"
            surface="resume-summaries"
            templates={SUMMARY_TEMPLATES}
            categories={SUMMARY_CATEGORIES}
            noun="summary"
            value={mapping.summary}
            onChange={(summary) => setMapping({ ...mapping, summary })}
            maxLength={SUMMARY_MAX_LENGTH}
            label="Summary templates"
          />
        ) : null}
      </section>

      <section
        data-resume-section="contact"
        data-rail-section="contact"
        tabIndex={-1}
        className={EDITOR_SECTION_CLS}
      >
        <h3 className="resume-editor-section__title text-ink mb-1.5">Contact</h3>
        {readOnly ? (
          <p className={cn('text-ink3', chromeText.base)}>
            Contact details are private to the résumé owner.
          </p>
        ) : (
          <ContactFields mapping={mapping} setMapping={setMapping} />
        )}
      </section>

      <ExperienceSection state={state} />

      <section
        data-resume-section="skills"
        data-rail-section="skills"
        tabIndex={-1}
        className={EDITOR_SECTION_CLS}
      >
        <SectionHead
          title="Skills"
          count={mapping.skills.length}
          onAdd={addSkill}
          addLabel="Add skill"
          readOnly={readOnly}
        />
        {mapping.skills.length > 0 && (
          <div className="resume-editor-skill-cols mb-1 flex items-center gap-1.5 px-0.5">
            <span className={cn('flex-1 min-w-[120px]', fieldColLabelCls)}>Skill</span>
            <span className={cn('flex-1 min-w-[140px]', fieldColLabelCls)}>Match tags</span>
            {!readOnly && <span className="w-7 shrink-0" aria-hidden />}
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          {mapping.skills.map((s, i) => (
            <div key={i} className="resume-editor-skill-row flex flex-wrap items-center gap-1.5">
              <input
                data-resume-field={`skills.${i}.name`}
                value={s.name}
                onChange={(e) => updateSkill(i, { name: e.target.value })}
                disabled={readOnly}
                placeholder="Skill"
                aria-label="Skill"
                className={cn('flex-1 min-w-[120px]', inputCls, chromeText.sm)}
              />
              <TagListInput
                tags={s.tags}
                displayValue={skillTagsDisplayValue(s.name, s.tags)}
                onTagsChange={(tags) => updateSkill(i, { tags })}
                disabled={readOnly}
                placeholder="optional: aws, backend"
                aria-label="Match tags"
                className={cn('flex-1 min-w-[140px]', inputCls, chromeText.sm)}
              />
              {!readOnly && (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => removeSkill(i)}
                  className={EDITOR_REMOVE_CLS}
                  aria-label={`Remove skill ${s.name || i + 1}`}
                >
                  <Trash2Icon className="h-3 w-3" aria-hidden />
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      <ProjectsSection state={state} />
      <EducationSection state={state} />
      <CertificationsSection state={state} />

      <div data-rail-section="more" tabIndex={-1} className="flex flex-col gap-2 outline-none">
        <StringListSection
          title="Awards"
          items={mapping.awards ?? []}
          onChange={(v) => setMapping({ ...mapping, awards: v })}
          readOnly={readOnly}
          placeholder="Award or honor"
        />
        <StringListSection
          title="Publications"
          items={mapping.publications ?? []}
          onChange={(v) => setMapping({ ...mapping, publications: v })}
          readOnly={readOnly}
          placeholder="Title, venue, year"
        />
        <StringListSection
          title="Languages"
          items={mapping.languages ?? []}
          onChange={(v) => setMapping({ ...mapping, languages: v })}
          readOnly={readOnly}
          placeholder="e.g. Spanish (fluent)"
        />
      </div>
    </div>
  );
}
