import { Fragment } from 'react';
import { canonicalSkill } from '@jobs/shell/jobs/data/skillSpans';
import { InsightText } from '@jobs/shell/resume-insight/InsightText';
import { tidyResumeText } from '@/platform/api/resumesApi';
import {
  certLabel,
  type ResumeCertification,
  type ResumeMapping,
  type ResumeSkill,
} from './data/resumesApi';
import {
  resumeTargetKey,
  type ResumeEditTarget,
  type ResumeTemplateEditor,
} from './customize/editorModel';
import { InlineResumeText } from './InlineResumeText';
import {
  editableTargetProps,
  fanOutEditor,
  groupSkillsByCategory,
  isInternalSkillCategory,
  matchesFocus,
  targetClass,
} from './ResumeTemplateParts';
import type { IndexedResumeEntry } from './resumeTemplateUtils';

interface ResumeTemplateSkillsContentProps {
  visibleSkills: IndexedResumeEntry<ResumeSkill>[];
  serifLayout: boolean;
  skillLines: boolean;
  skillLayout: NonNullable<ResumeMapping['presentation']>['skillLayout'];
  editor?: ResumeTemplateEditor | undefined;
  focus?: string | undefined;
  entityInteractive: boolean;
  hybridInteractive: boolean;
  highlight: string;
}

export function ResumeTemplateSkillsContent({
  visibleSkills,
  serifLayout,
  skillLines,
  skillLayout,
  editor,
  focus,
  entityInteractive,
  hybridInteractive,
  highlight,
}: ResumeTemplateSkillsContentProps) {
  if (serifLayout || skillLines) {
    return (
      <div className="resume-template__skills resume-template__skills--lines text-sm space-y-0.5">
        {groupSkillsByCategory(visibleSkills).map((line) => {
          const first = line.entries[0]!;
          return (
            <p
              key={`skill-line-${line.category.toLowerCase()}`}
              className="resume-template__skill-line"
            >
              {line.category ? (
                <>
                  <strong className="resume-template__skill-category">
                    {editor ? (
                      <InlineResumeText
                        value={first.item.category ?? ''}
                        path={['skills', first.index, 'category']}
                        target={{ kind: 'section', section: 'skills' }}
                        label={`${line.category} skill category`}
                        editor={fanOutEditor(
                          editor,
                          line.entries.map(({ index }) => ['skills', index, 'category']),
                        )}
                        placeholder="Category"
                      />
                    ) : (
                      line.category
                    )}
                    :
                  </strong>{' '}
                </>
              ) : null}
              {line.entries.map(({ item: skill, index }, position) => {
                const target: ResumeEditTarget = {
                  kind: 'item',
                  section: 'skills',
                  index,
                };
                const name = tidyResumeText(skill.name);
                const canonical = name ? (canonicalSkill(name) ?? name) : undefined;
                return (
                  <Fragment key={resumeTargetKey(target)}>
                    {position > 0 ? ', ' : null}
                    <span
                      {...editableTargetProps(editor, target, `Skill · ${skill.name || index + 1}`)}
                      data-entity={hybridInteractive && canonical ? 'skill' : undefined}
                      data-entity-key={hybridInteractive && canonical ? canonical : undefined}
                      className={`resume-template__skill resume-template__editable-target ${matchesFocus(skill.tags, skill.name, focus) ? highlight : ''}${targetClass(editor, target)}`}
                    >
                      {editor ? (
                        <InlineResumeText
                          value={skill.name}
                          path={['skills', index, 'name']}
                          target={target}
                          label={`skill ${index + 1}`}
                          editor={editor}
                          placeholder="Skill"
                        />
                      ) : entityInteractive ? (
                        <InsightText text={name} whole />
                      ) : (
                        name
                      )}
                    </span>
                  </Fragment>
                );
              })}
            </p>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={`resume-template__skills flex flex-wrap text-sm ${
        skillLayout === 'chips' ? 'resume-template__skills--chips gap-1.5' : 'gap-x-3 gap-y-1'
      }`}
    >
      {visibleSkills.map(({ item: skill, index }) => {
        const target: ResumeEditTarget = { kind: 'item', section: 'skills', index };
        const name = tidyResumeText(skill.name);
        const category = tidyResumeText(skill.category);
        const canonical = name ? (canonicalSkill(name) ?? name) : undefined;
        return (
          <span
            key={resumeTargetKey(target)}
            {...editableTargetProps(editor, target, `Skill · ${skill.name || index + 1}`)}
            data-entity={hybridInteractive && canonical ? 'skill' : undefined}
            data-entity-key={hybridInteractive && canonical ? canonical : undefined}
            className={`resume-template__skill resume-template__editable-target ${
              skillLayout === 'chips'
                ? 'inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs'
                : ''
            } ${matchesFocus(skill.tags, skill.name, focus) ? highlight : ''}${targetClass(editor, target)}`}
          >
            <strong>
              {editor ? (
                <InlineResumeText
                  value={skill.name}
                  path={['skills', index, 'name']}
                  target={target}
                  label={`skill ${index + 1}`}
                  editor={editor}
                  placeholder="Skill"
                />
              ) : entityInteractive ? (
                <InsightText text={name} whole />
              ) : (
                name
              )}
            </strong>
            {!isInternalSkillCategory(category) &&
            (category || (editor && !editor.isLocked?.(target))) ? (
              <>
                {' ('}
                {editor ? (
                  <InlineResumeText
                    value={skill.category}
                    path={['skills', index, 'category']}
                    target={target}
                    label={`${skill.name || 'skill'} category`}
                    editor={editor}
                    placeholder="category"
                  />
                ) : (
                  category
                )}
                {')'}
              </>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

interface ResumeTemplateCertificationsContentProps {
  visibleCertifications: IndexedResumeEntry<ResumeCertification>[];
  rawCertifications: ResumeMapping['certifications'];
  editor?: ResumeTemplateEditor | undefined;
}

export function ResumeTemplateCertificationsContent({
  visibleCertifications,
  rawCertifications,
  editor,
}: ResumeTemplateCertificationsContentProps) {
  return (
    <ul className="resume-template__bullets list-disc pl-5 text-sm">
      {visibleCertifications.map(({ item: certification, index }) => {
        const target: ResumeEditTarget = {
          kind: 'item',
          section: 'certifications',
          index,
        };
        const raw = rawCertifications[index];
        return (
          <li
            key={resumeTargetKey(target)}
            {...editableTargetProps(
              editor,
              target,
              `Certification · ${certification.name || index + 1}`,
            )}
            className={`resume-template__editable-target${targetClass(editor, target)}`}
          >
            {editor ? (
              <>
                <InlineResumeText
                  value={certification.name}
                  path={
                    typeof raw === 'string'
                      ? ['certifications', index]
                      : ['certifications', index, 'name']
                  }
                  target={target}
                  label={`certification ${index + 1} name`}
                  editor={editor}
                  placeholder="Certification"
                />
                {typeof raw !== 'string' && (certification.issuer || editor) ? (
                  <>
                    {' — '}
                    <InlineResumeText
                      value={certification.issuer ?? ''}
                      path={['certifications', index, 'issuer']}
                      target={target}
                      label={`certification ${index + 1} issuer`}
                      editor={editor}
                      placeholder="Issuer"
                    />
                  </>
                ) : null}
                {typeof raw !== 'string' && (certification.date || editor) ? (
                  <>
                    {' — '}
                    <InlineResumeText
                      value={certification.date ?? ''}
                      path={['certifications', index, 'date']}
                      target={target}
                      label={`certification ${index + 1} date`}
                      editor={editor}
                      placeholder="Date"
                    />
                  </>
                ) : null}
              </>
            ) : (
              certLabel(certification)
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface ResumeTemplateStringListContentProps {
  section: 'awards' | 'publications';
  items: IndexedResumeEntry<string>[];
  itemLabel: string;
  editor?: ResumeTemplateEditor | undefined;
}

export function ResumeTemplateStringListContent({
  section,
  items,
  itemLabel,
  editor,
}: ResumeTemplateStringListContentProps) {
  const lower = itemLabel.toLowerCase();
  return (
    <ul className="resume-template__bullets list-disc pl-5 text-sm">
      {items.map(({ item, index }) => {
        const target: ResumeEditTarget = { kind: 'item', section, index };
        return (
          <li
            key={resumeTargetKey(target)}
            {...editableTargetProps(editor, target, `${itemLabel} ${index + 1}`)}
            className={`resume-template__editable-target${targetClass(editor, target)}`}
          >
            {editor ? (
              <InlineResumeText
                value={item}
                path={[section, index]}
                target={target}
                label={`${lower} ${index + 1}`}
                editor={editor}
                placeholder={itemLabel}
              />
            ) : (
              tidyResumeText(item)
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface ResumeTemplateLanguagesContentProps {
  visibleLanguages: IndexedResumeEntry<string>[];
  editor?: ResumeTemplateEditor | undefined;
}

export function ResumeTemplateLanguagesContent({
  visibleLanguages,
  editor,
}: ResumeTemplateLanguagesContentProps) {
  return (
    <p className="resume-template__summary text-sm">
      {visibleLanguages.map(({ item: language, index }, position) => {
        const target: ResumeEditTarget = { kind: 'item', section: 'languages', index };
        return (
          <span
            key={resumeTargetKey(target)}
            {...editableTargetProps(editor, target, `Language ${index + 1}`)}
            className={`resume-template__editable-target${targetClass(editor, target)}`}
          >
            {position > 0 ? ' · ' : null}
            {editor ? (
              <InlineResumeText
                value={language}
                path={['languages', index]}
                target={target}
                label={`language ${index + 1}`}
                editor={editor}
                placeholder="Language"
              />
            ) : (
              tidyResumeText(language)
            )}
          </span>
        );
      })}
    </p>
  );
}
