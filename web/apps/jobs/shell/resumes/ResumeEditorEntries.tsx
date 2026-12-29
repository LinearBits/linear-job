import { PlusIcon, Trash2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { chromeText } from '@/shell/chromeUi';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import { BulletImprover } from './BulletImprover';
import { BULLET_CATEGORIES, BULLET_MAX_LENGTH, BULLET_TEMPLATES } from './customize/resumeSnippets';
import { certList } from './data/resumesApi';
import { SectionHead, TagListInput } from './ResumeEditorFormParts';
import {
  bulletList,
  fieldColLabelCls,
  RESUME_EDITOR_INPUT_CLS as inputCls,
} from './resumeEditorHelpers';
import type { ResumeEditorState } from './useResumeEditorState';

export const EDITOR_SECTION_CLS =
  'resume-editor-section rounded-lg border border-edge bg-panel p-2.5';
export const EDITOR_REMOVE_CLS =
  'resume-editor-remove shrink-0 rounded-md border border-edge bg-panel2 px-1.5 py-1.5 text-ink3 hover:text-bad hover:border-bad/40';
const REMOVE_TEXT_CLS =
  'resume-editor-remove rounded-md border border-edge bg-panel2 px-1.5 py-0.5 text-[12px] text-ink3 hover:text-bad hover:border-bad/40';
const ADD_BULLET_CLS =
  'resume-editor-add inline-flex items-center gap-1 self-start rounded-md border border-edge bg-panel px-1.5 py-0.5 text-[12px] text-ink2 transition-colors hover:border-[color-mix(in_oklab,var(--text)_18%,var(--border))] hover:bg-[var(--jobs-muted-fill)] hover:text-ink';

/** Ready bullets for a role or a project. The one you pick is added as a new bullet. */
function BulletLibrary({ onAdd }: { onAdd: (text: string) => void }) {
  return (
    <TextTemplateTools
      only="templates"
      surface="resume-bullets"
      templates={BULLET_TEMPLATES}
      categories={BULLET_CATEGORIES}
      noun="bullet"
      value=""
      onChange={onAdd}
      maxLength={BULLET_MAX_LENGTH}
      label="Add from a template"
      editorPlaceholder="Cut {{what}} from {{before}} to {{after}} by {{how}}."
    />
  );
}

/** Keeps a good bullet for the next résumé. */
function KeepBullet({ text }: { text: string }) {
  return (
    <TextTemplateTools
      only="save"
      iconOnly
      surface="resume-bullets"
      templates={BULLET_TEMPLATES}
      categories={BULLET_CATEGORIES}
      noun="bullet"
      value={text}
      onChange={() => undefined}
      maxLength={BULLET_MAX_LENGTH}
    />
  );
}

export function ExperienceSection({ state }: { state: ResumeEditorState }) {
  const {
    resume,
    readOnly,
    mapping,
    canImproveBullets,
    quantStatus,
    updateExp,
    addExperience,
    removeExperience,
    updateExpBullet,
    addExpBullet,
    removeExpBullet,
  } = state;

  return (
    <section
      data-resume-section="experience"
      data-rail-section="experience"
      tabIndex={-1}
      className={EDITOR_SECTION_CLS}
    >
      <SectionHead
        title="Experience"
        count={mapping.experience.length}
        onAdd={addExperience}
        addLabel="Add role"
        readOnly={readOnly}
      />
      {mapping.experience.length > 0 && (
        <div className="resume-editor-exp-cols mb-1 hidden items-center gap-1.5 px-0.5 sm:flex">
          <div className="grid flex-1 gap-1.5 sm:grid-cols-2">
            <span className={fieldColLabelCls}>Role</span>
            <span className={fieldColLabelCls}>Company</span>
          </div>
          {!readOnly && <span className="w-7 shrink-0" aria-hidden />}
        </div>
      )}
      {mapping.experience.map((exp, ei) => {
        const entryLabel = exp.role || exp.company || `role ${ei + 1}`;
        return (
          <div key={ei} className="resume-editor-experience">
            <div className="flex items-start gap-1.5">
              <div className="grid flex-1 gap-1.5 sm:grid-cols-2">
                <input
                  data-resume-field={`experience.${ei}.role`}
                  value={exp.role}
                  onChange={(e) => updateExp(ei, { role: e.target.value })}
                  disabled={readOnly}
                  placeholder="Backend Engineer"
                  aria-label="Role"
                  className={cn(inputCls, chromeText.sm)}
                />
                <input
                  data-resume-field={`experience.${ei}.company`}
                  value={exp.company}
                  onChange={(e) => updateExp(ei, { company: e.target.value })}
                  disabled={readOnly}
                  placeholder="Northwind"
                  aria-label="Company"
                  className={cn(inputCls, chromeText.sm)}
                />
                <input
                  data-resume-field={`experience.${ei}.start`}
                  value={exp.start}
                  onChange={(e) => updateExp(ei, { start: e.target.value })}
                  disabled={readOnly}
                  placeholder="Mar 2021"
                  aria-label="Start"
                  className={cn(inputCls, chromeText.sm)}
                />
                <input
                  data-resume-field={`experience.${ei}.end`}
                  value={exp.end}
                  onChange={(e) => updateExp(ei, { end: e.target.value })}
                  disabled={readOnly}
                  placeholder="Present"
                  aria-label="End"
                  className={cn(inputCls, chromeText.sm)}
                />
              </div>
              {!readOnly && (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => removeExperience(ei)}
                  className={EDITOR_REMOVE_CLS}
                  aria-label={`Remove ${entryLabel}`}
                >
                  <Trash2Icon className="h-3 w-3" aria-hidden />
                </button>
              )}
            </div>
            <div className="mt-1.5 flex flex-col gap-1.5">
              {bulletList(exp.bullets).map((b, bi) => (
                <div key={bi} className="resume-editor-bullet">
                  <div className="resume-editor-bullet-row flex items-start gap-1.5">
                    <textarea
                      data-resume-field={`experience.${ei}.bullets.${bi}.text`}
                      value={b.text}
                      onChange={(e) => updateExpBullet(ei, bi, e.target.value, b.tags)}
                      disabled={readOnly}
                      rows={2}
                      placeholder="Cut report time from 3 days to 2 hours by loading only what changed."
                      aria-label={`Experience bullet ${bi + 1} for ${exp.role || exp.company || 'role'}`}
                      className={cn('flex-1 resize-y', inputCls, chromeText.sm)}
                    />
                    <div className="flex w-28 shrink-0 flex-col gap-1">
                      <TagListInput
                        tags={b.tags}
                        onTagsChange={(tags) => updateExpBullet(ei, bi, b.text, tags)}
                        disabled={readOnly}
                        placeholder="tags"
                        aria-label={`Tags for experience bullet ${bi + 1}`}
                        className={cn(inputCls, chromeText.sm)}
                      />
                      {!readOnly && (
                        <div className="flex items-center gap-1">
                          <button
                            tabIndex={0}
                            type="button"
                            onClick={() => removeExpBullet(ei, bi)}
                            className={REMOVE_TEXT_CLS}
                            aria-label={`Remove experience bullet ${bi + 1}`}
                          >
                            Remove
                          </button>
                          <KeepBullet text={b.text} />
                        </div>
                      )}
                    </div>
                  </div>
                  {!readOnly && (
                    <BulletImprover
                      resumeId={resume.id}
                      text={b.text}
                      role={exp.role}
                      company={exp.company}
                      canUseAI={canImproveBullets}
                      quantStatus={quantStatus}
                      showGradeLink
                      onAccept={(nt) => updateExpBullet(ei, bi, nt, b.tags)}
                    />
                  )}
                </div>
              ))}
              {!readOnly && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => addExpBullet(ei)}
                    className={ADD_BULLET_CLS}
                  >
                    <PlusIcon className="h-3 w-3" aria-hidden /> Add bullet
                  </button>
                  <BulletLibrary onAdd={(text) => addExpBullet(ei, text)} />
                </div>
              )}
            </div>
          </div>
        );
      })}
      {mapping.experience.length === 0 && (
        <p className={cn('text-ink3', chromeText.sm)}>No experience entries yet.</p>
      )}
    </section>
  );
}

export function ProjectsSection({ state }: { state: ResumeEditorState }) {
  const {
    resume,
    readOnly,
    mapping,
    canImproveBullets,
    quantStatus,
    updateProject,
    addProject,
    removeProject,
    updateProjectBullet,
    addProjectBullet,
    removeProjectBullet,
  } = state;

  return (
    <section
      data-resume-section="projects"
      data-rail-section="projects"
      tabIndex={-1}
      className={EDITOR_SECTION_CLS}
    >
      <SectionHead
        title="Projects"
        count={mapping.projects.length}
        onAdd={addProject}
        addLabel="Add project"
        readOnly={readOnly}
      />
      {mapping.projects.map((p, pi) => (
        <div key={pi} className="resume-editor-experience">
          <div className="flex items-start gap-1.5">
            <div className="flex flex-1 flex-col gap-1.5">
              <input
                data-resume-field={`projects.${pi}.name`}
                value={p.name}
                onChange={(e) => updateProject(pi, { name: e.target.value })}
                disabled={readOnly}
                placeholder="Project name"
                aria-label="Project name"
                className={cn(inputCls, chromeText.sm)}
              />
              <div className="grid gap-1.5 sm:grid-cols-2">
                <input
                  data-resume-field={`projects.${pi}.role`}
                  value={p.role ?? ''}
                  onChange={(e) => updateProject(pi, { role: e.target.value })}
                  disabled={readOnly}
                  placeholder="Role, e.g. Independent product"
                  aria-label={`Role on ${p.name || `project ${pi + 1}`}`}
                  className={cn(inputCls, chromeText.sm)}
                />
                <input
                  data-resume-field={`projects.${pi}.link`}
                  value={p.link ?? ''}
                  onChange={(e) => updateProject(pi, { link: e.target.value })}
                  disabled={readOnly}
                  placeholder="Link, e.g. www.example.com"
                  aria-label={`Link for ${p.name || `project ${pi + 1}`}`}
                  className={cn(inputCls, chromeText.sm)}
                />
              </div>
              <TagListInput
                tags={p.tags}
                onTagsChange={(tags) => updateProject(pi, { tags })}
                disabled={readOnly}
                placeholder="tags"
                aria-label={`Tags for ${p.name || `project ${pi + 1}`}`}
                className={cn(inputCls, chromeText.sm)}
              />
            </div>
            {!readOnly && (
              <button
                tabIndex={0}
                type="button"
                onClick={() => removeProject(pi)}
                className={EDITOR_REMOVE_CLS}
                aria-label={`Remove ${p.name || `project ${pi + 1}`}`}
              >
                <Trash2Icon className="h-3 w-3" aria-hidden />
              </button>
            )}
          </div>
          <div className="mt-1.5 flex flex-col gap-1.5">
            {bulletList(p.bullets).map((b, bi) => (
              <div key={bi} className="resume-editor-bullet">
                <div className="resume-editor-bullet-row flex items-start gap-1.5">
                  <textarea
                    data-resume-field={`projects.${pi}.bullets.${bi}.text`}
                    value={b.text}
                    onChange={(e) => updateProjectBullet(pi, bi, e.target.value, b.tags)}
                    disabled={readOnly}
                    rows={2}
                    placeholder="Cut report time from 3 days to 2 hours by loading only what changed."
                    aria-label={`Project bullet ${bi + 1} for ${p.name || 'project'}`}
                    className={cn('flex-1 resize-y', inputCls, chromeText.sm)}
                  />
                  <div className="flex w-28 shrink-0 flex-col gap-1">
                    <TagListInput
                      tags={b.tags}
                      onTagsChange={(tags) => updateProjectBullet(pi, bi, b.text, tags)}
                      disabled={readOnly}
                      placeholder="tags"
                      aria-label={`Tags for project bullet ${bi + 1}`}
                      className={cn(inputCls, chromeText.sm)}
                    />
                    {!readOnly && (
                      <div className="flex items-center gap-1">
                        <button
                          tabIndex={0}
                          type="button"
                          onClick={() => removeProjectBullet(pi, bi)}
                          className={REMOVE_TEXT_CLS}
                          aria-label={`Remove project bullet ${bi + 1}`}
                        >
                          Remove
                        </button>
                        <KeepBullet text={b.text} />
                      </div>
                    )}
                  </div>
                </div>
                {!readOnly && (
                  <BulletImprover
                    resumeId={resume.id}
                    text={b.text}
                    canUseAI={canImproveBullets}
                    quantStatus={quantStatus}
                    showGradeLink
                    onAccept={(nt) => updateProjectBullet(pi, bi, nt, b.tags)}
                  />
                )}
              </div>
            ))}
            {!readOnly && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => addProjectBullet(pi)}
                  className={ADD_BULLET_CLS}
                >
                  <PlusIcon className="h-3 w-3" aria-hidden /> Add bullet
                </button>
                <BulletLibrary onAdd={(text) => addProjectBullet(pi, text)} />
              </div>
            )}
          </div>
        </div>
      ))}
      {mapping.projects.length === 0 && (
        <p className={cn('text-ink3', chromeText.sm)}>No projects yet.</p>
      )}
    </section>
  );
}

export function EducationSection({ state }: { state: ResumeEditorState }) {
  const { readOnly, mapping, updateEducation, addEducation, removeEducation } = state;

  return (
    <section
      data-resume-section="education"
      data-rail-section="education"
      tabIndex={-1}
      className={EDITOR_SECTION_CLS}
    >
      <SectionHead
        title="Education"
        count={mapping.education.length}
        onAdd={addEducation}
        addLabel="Add school"
        readOnly={readOnly}
      />
      {mapping.education.map((edu, i) => (
        <div key={i} className="resume-editor-experience">
          <div className="flex items-start gap-1.5">
            <div className="grid flex-1 gap-1.5 sm:grid-cols-2">
              <input
                data-resume-field={`education.${i}.school`}
                value={edu.school}
                onChange={(e) => updateEducation(i, { school: e.target.value })}
                disabled={readOnly}
                placeholder="School"
                aria-label="School"
                className={cn(inputCls, chromeText.sm)}
              />
              <input
                data-resume-field={`education.${i}.degree`}
                value={edu.degree}
                onChange={(e) => updateEducation(i, { degree: e.target.value })}
                disabled={readOnly}
                placeholder="Degree"
                aria-label="Degree"
                className={cn(inputCls, chromeText.sm)}
              />
              <input
                data-resume-field={`education.${i}.start`}
                value={edu.start}
                onChange={(e) => updateEducation(i, { start: e.target.value })}
                disabled={readOnly}
                placeholder="Start"
                aria-label="Education start"
                className={cn(inputCls, chromeText.sm)}
              />
              <input
                data-resume-field={`education.${i}.end`}
                value={edu.end}
                onChange={(e) => updateEducation(i, { end: e.target.value })}
                disabled={readOnly}
                placeholder="End"
                aria-label="Education end"
                className={cn(inputCls, chromeText.sm)}
              />
              <input
                data-resume-field={`education.${i}.details`}
                value={edu.details}
                onChange={(e) => updateEducation(i, { details: e.target.value })}
                disabled={readOnly}
                placeholder="Details (e.g. GPA, honors)"
                aria-label="Education details"
                className={cn('sm:col-span-2', inputCls, chromeText.sm)}
              />
            </div>
            {!readOnly && (
              <button
                tabIndex={0}
                type="button"
                onClick={() => removeEducation(i)}
                className={EDITOR_REMOVE_CLS}
                aria-label={`Remove ${edu.school || edu.degree || 'education entry'}`}
              >
                <Trash2Icon className="h-3 w-3" aria-hidden />
              </button>
            )}
          </div>
        </div>
      ))}
      {mapping.education.length === 0 && (
        <p className={cn('text-ink3', chromeText.sm)}>No education entries yet.</p>
      )}
    </section>
  );
}

export function CertificationsSection({ state }: { state: ResumeEditorState }) {
  const { readOnly, mapping, updateCertification, addCertification, removeCertification } = state;

  return (
    <section data-rail-section="certifications" tabIndex={-1} className={EDITOR_SECTION_CLS}>
      <SectionHead
        title="Certifications"
        count={certList(mapping.certifications).length}
        onAdd={addCertification}
        addLabel="Add certification"
        readOnly={readOnly}
      />
      <div className="flex flex-col">
        {certList(mapping.certifications).map((c, i) => (
          <div key={i} className="resume-editor-cert flex items-start gap-1.5">
            <div className="grid flex-1 gap-1.5 sm:grid-cols-2">
              <input
                data-resume-field={`certifications.${i}.name`}
                value={c.name}
                onChange={(e) => updateCertification(i, { name: e.target.value })}
                disabled={readOnly}
                placeholder="Certification"
                aria-label="Certification"
                className={cn(inputCls, chromeText.sm)}
              />
              <input
                value={c.issuer ?? ''}
                onChange={(e) => updateCertification(i, { issuer: e.target.value })}
                disabled={readOnly}
                placeholder="Issuer"
                aria-label="Issuer"
                className={cn(inputCls, chromeText.sm)}
              />
              <input
                value={c.date ?? ''}
                onChange={(e) => updateCertification(i, { date: e.target.value })}
                disabled={readOnly}
                placeholder="Date (e.g. 2024)"
                aria-label="Certification date"
                className={cn(inputCls, chromeText.sm)}
              />
              <input
                value={c.url ?? ''}
                onChange={(e) => updateCertification(i, { url: e.target.value })}
                disabled={readOnly}
                placeholder="Credential URL"
                aria-label="Credential URL"
                className={cn(inputCls, chromeText.sm)}
              />
            </div>
            {!readOnly && (
              <button
                tabIndex={0}
                type="button"
                onClick={() => removeCertification(i)}
                className={EDITOR_REMOVE_CLS}
                aria-label={`Remove ${c.name || 'certification'}`}
              >
                <Trash2Icon className="h-3 w-3" aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
      {certList(mapping.certifications).length === 0 && (
        <p className={cn('text-ink3', chromeText.sm)}>No certifications yet.</p>
      )}
    </section>
  );
}
