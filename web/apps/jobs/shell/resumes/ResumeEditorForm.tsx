import { useId } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { chromeText } from '@/shell/chromeUi';
import { BulletImprover } from './BulletImprover';
import { certList } from './data/resumesApi';
import { ParseReviewNotice } from './ParseReviewNotice';
import { SectionHead, StringListSection, TagListInput } from './ResumeEditorFormParts';
import {
  bulletList,
  fieldColLabelCls,
  RESUME_EDITOR_INPUT_CLS as inputCls,
  skillTagsDisplayValue,
} from './resumeEditorHelpers';
import type { ResumeEditorState } from './useResumeEditorState';

const linkList = (text: string) =>
  text
    .split(',')
    .map((link) => link.trim())
    .filter(Boolean);

const SECTION_CLS = 'resume-editor-section rounded-lg border border-edge bg-panel p-2.5';
const REMOVE_CLS =
  'resume-editor-remove shrink-0 rounded-md border border-edge bg-panel2 px-1.5 py-1.5 text-ink3 hover:text-bad hover:border-bad/40';
const REMOVE_TEXT_CLS =
  'resume-editor-remove rounded-md border border-edge bg-panel2 px-1.5 py-0.5 text-[11px] text-ink3 hover:text-bad hover:border-bad/40';
const ADD_BULLET_CLS =
  'resume-editor-add inline-flex items-center gap-1 self-start rounded-md border border-edge bg-panel px-1.5 py-0.5 text-[11px] text-ink2 transition-colors hover:border-[color-mix(in_oklab,var(--text)_18%,var(--border))] hover:bg-[var(--jobs-muted-fill)] hover:text-ink';

const CONTACT_FIELDS = [
  { field: 'name', label: 'Name', placeholder: 'Full name' },
  { field: 'headline', label: 'Headline', placeholder: 'Title under your name' },
  { field: 'tagline', label: 'Tagline', placeholder: 'Focus line, e.g. React | AWS' },
  { field: 'email', label: 'Email', placeholder: 'you@example.com' },
  { field: 'phone', label: 'Phone', placeholder: 'Phone' },
  { field: 'location', label: 'Location', placeholder: 'City, region' },
] as const;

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
    canImproveBullets,
    quantStatus,
    editorFormRef,
    focusParseField,
    updateSkill,
    addSkill,
    removeSkill,
    updateExp,
    addExperience,
    removeExperience,
    updateExpBullet,
    addExpBullet,
    removeExpBullet,
    updateProject,
    addProject,
    removeProject,
    updateProjectBullet,
    addProjectBullet,
    removeProjectBullet,
    updateEducation,
    addEducation,
    removeEducation,
    updateCertification,
    addCertification,
    removeCertification,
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
        className={SECTION_CLS}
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
      </section>

      <section
        data-resume-section="contact"
        data-rail-section="contact"
        tabIndex={-1}
        className={SECTION_CLS}
      >
        <h3 className="resume-editor-section__title text-ink mb-1.5">Contact</h3>
        {readOnly ? (
          <p className={cn('text-ink3', chromeText.base)}>
            Contact details are private to the résumé owner.
          </p>
        ) : (
          <>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {CONTACT_FIELDS.map(({ field, label, placeholder }) => (
                <input
                  key={field}
                  data-resume-field={`contact.${field}`}
                  value={mapping.contact?.[field] ?? ''}
                  onChange={(e) =>
                    setMapping({
                      ...mapping,
                      contact: { ...mapping.contact, [field]: e.target.value },
                    })
                  }
                  placeholder={placeholder}
                  aria-label={label}
                  className={cn(inputCls, chromeText.base)}
                />
              ))}
            </div>
            <TagListInput
              data-resume-field="contact.links"
              tags={mapping.contact?.links ?? []}
              parse={linkList}
              onTagsChange={(links) =>
                setMapping({ ...mapping, contact: { ...mapping.contact, links } })
              }
              placeholder="Links, comma separated (LinkedIn, GitHub, portfolio)"
              aria-label="Links (comma separated)"
              className={cn('mt-1.5', inputCls, chromeText.base)}
            />
          </>
        )}
      </section>

      <section
        data-resume-section="experience"
        data-rail-section="experience"
        tabIndex={-1}
        className={SECTION_CLS}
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
                    placeholder="Role"
                    aria-label="Role"
                    className={cn(inputCls, chromeText.sm)}
                  />
                  <input
                    data-resume-field={`experience.${ei}.company`}
                    value={exp.company}
                    onChange={(e) => updateExp(ei, { company: e.target.value })}
                    disabled={readOnly}
                    placeholder="Company"
                    aria-label="Company"
                    className={cn(inputCls, chromeText.sm)}
                  />
                  <input
                    data-resume-field={`experience.${ei}.start`}
                    value={exp.start}
                    onChange={(e) => updateExp(ei, { start: e.target.value })}
                    disabled={readOnly}
                    placeholder="Start (e.g. 2021)"
                    aria-label="Start"
                    className={cn(inputCls, chromeText.sm)}
                  />
                  <input
                    data-resume-field={`experience.${ei}.end`}
                    value={exp.end}
                    onChange={(e) => updateExp(ei, { end: e.target.value })}
                    disabled={readOnly}
                    placeholder="End (or Present)"
                    aria-label="End"
                    className={cn(inputCls, chromeText.sm)}
                  />
                </div>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => removeExperience(ei)}
                    className={REMOVE_CLS}
                    aria-label={`Remove ${entryLabel}`}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden />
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
                        placeholder="Bullet"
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
                          <button
                            type="button"
                            onClick={() => removeExpBullet(ei, bi)}
                            className={REMOVE_TEXT_CLS}
                            aria-label={`Remove experience bullet ${bi + 1}`}
                          >
                            Remove
                          </button>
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
                  <button type="button" onClick={() => addExpBullet(ei)} className={ADD_BULLET_CLS}>
                    <Plus className="h-3 w-3" aria-hidden /> Add bullet
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {mapping.experience.length === 0 && (
          <p className={cn('text-ink3', chromeText.sm)}>No experience entries yet.</p>
        )}
      </section>

      <section
        data-resume-section="skills"
        data-rail-section="skills"
        tabIndex={-1}
        className={SECTION_CLS}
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
                  type="button"
                  onClick={() => removeSkill(i)}
                  className={REMOVE_CLS}
                  aria-label={`Remove skill ${s.name || i + 1}`}
                >
                  <Trash2 className="h-3 w-3" aria-hidden />
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      <section
        data-resume-section="projects"
        data-rail-section="projects"
        tabIndex={-1}
        className={SECTION_CLS}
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
                  type="button"
                  onClick={() => removeProject(pi)}
                  className={REMOVE_CLS}
                  aria-label={`Remove ${p.name || `project ${pi + 1}`}`}
                >
                  <Trash2 className="h-3 w-3" aria-hidden />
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
                      placeholder="Bullet"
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
                        <button
                          type="button"
                          onClick={() => removeProjectBullet(pi, bi)}
                          className={REMOVE_TEXT_CLS}
                          aria-label={`Remove project bullet ${bi + 1}`}
                        >
                          Remove
                        </button>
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
                <button
                  type="button"
                  onClick={() => addProjectBullet(pi)}
                  className={ADD_BULLET_CLS}
                >
                  <Plus className="h-3 w-3" aria-hidden /> Add bullet
                </button>
              )}
            </div>
          </div>
        ))}
        {mapping.projects.length === 0 && (
          <p className={cn('text-ink3', chromeText.sm)}>No projects yet.</p>
        )}
      </section>

      <section
        data-resume-section="education"
        data-rail-section="education"
        tabIndex={-1}
        className={SECTION_CLS}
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
                  type="button"
                  onClick={() => removeEducation(i)}
                  className={REMOVE_CLS}
                  aria-label={`Remove ${edu.school || edu.degree || 'education entry'}`}
                >
                  <Trash2 className="h-3 w-3" aria-hidden />
                </button>
              )}
            </div>
          </div>
        ))}
        {mapping.education.length === 0 && (
          <p className={cn('text-ink3', chromeText.sm)}>No education entries yet.</p>
        )}
      </section>

      <section data-rail-section="certifications" tabIndex={-1} className={SECTION_CLS}>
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
                  type="button"
                  onClick={() => removeCertification(i)}
                  className={REMOVE_CLS}
                  aria-label={`Remove ${c.name || 'certification'}`}
                >
                  <Trash2 className="h-3 w-3" aria-hidden />
                </button>
              )}
            </div>
          ))}
        </div>
        {certList(mapping.certifications).length === 0 && (
          <p className={cn('text-ink3', chromeText.sm)}>No certifications yet.</p>
        )}
      </section>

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
