import { forwardRef, type CSSProperties } from 'react';
import { certLabel, certList, type ResumeMapping, type ResumeSectionId } from './data/resumesApi';
import { resolveSectionOrder, type ResumeTemplateEditor } from './customize/editorModel';
import { InlineResumeText } from './InlineResumeText';
import { BULLET_GLYPHS } from './sectionBullets';
import { hasSourceStyle } from './source/originalTemplate';
import './source/original-template.css';
import {
  TEMPLATE_CATALOG,
  type CatalogTemplateId,
  type TemplateCategory,
} from './templates/templateCatalog';
import './templates/resume-templates.css';
import {
  BASE_THEME,
  editableTargetProps,
  renderEditableXrayBadges,
  renderRichText,
  ResumeSections,
  resumeTemplateLook,
  targetClass,
} from './ResumeTemplateParts';
import { ResumeTemplateEducationContent } from './ResumeTemplateEducationSection';
import { ResumeTemplateHeader } from './ResumeTemplateHeader';
import {
  ResumeTemplateCertificationsContent,
  ResumeTemplateLanguagesContent,
  ResumeTemplateSkillsContent,
  ResumeTemplateStringListContent,
} from './ResumeTemplateListSections';
import {
  buildResumeTemplateRootStyle,
  hasResumeText,
  visibleResumeEntries,
} from './resumeTemplateUtils';
import {
  ResumeTemplateExperienceContent,
  ResumeTemplateProjectsContent,
} from './ResumeTemplateWorkSections';

export type ResumeTemplateId = 'original' | CatalogTemplateId;

export type ResumeTemplateCategory = 'all' | TemplateCategory;

export interface ResumeTemplateEntry {
  id: ResumeTemplateId;
  label: string;
  blurb: string;
  category: TemplateCategory;
  /** Shown to everyone; the rest are a staff preview until released. */
  public: boolean;
}

/** Template gallery entries: "Your original", then the catalog in its own order. */
export const RESUME_TEMPLATES: readonly ResumeTemplateEntry[] = [
  {
    id: 'original',
    label: 'Your original',
    blurb: 'The fonts, sizes, colors and rules read from your file',
    category: 'classic',
    public: true,
  },
  ...TEMPLATE_CATALOG.map(({ id, label, blurb, category, public: isPublic }) => ({
    id,
    label,
    blurb,
    category,
    public: isPublic,
  })),
];

const DEFAULT_TEMPLATE_ID: ResumeTemplateId = 'classic';
const TEMPLATE_IDS = new Set<string>(RESUME_TEMPLATES.map((template) => template.id));

/**
 * The gallery for one résumé: the public templates, the staff preview for
 * staff, the template already in use (whatever it is), and "Your original"
 * only when its file's look was measured.
 */
export function availableResumeTemplates(
  mapping: Pick<ResumeMapping, 'presentation' | 'templateId'>,
  { staff = false }: { staff?: boolean } = {},
): readonly ResumeTemplateEntry[] {
  const current = resolveTemplate(mapping.templateId);
  return RESUME_TEMPLATES.filter((template) =>
    template.id === 'original'
      ? hasSourceStyle(mapping.presentation)
      : template.public || staff || template.id === current,
  );
}

export function resolveTemplate(id: string | undefined): ResumeTemplateId {
  return id && TEMPLATE_IDS.has(id) ? (id as ResumeTemplateId) : DEFAULT_TEMPLATE_ID;
}

interface ResumeTemplateProps {
  mapping: ResumeMapping;
  focus?: string | undefined;
  className?: string | undefined;
  /** Overrides mapping.templateId when set (e.g. live picker preview). */
  templateId?: string | undefined;
  /** Non-owner viewers: hide the owner's contact PII (email/phone/location/links). */
  redactContact?: boolean;
  /** Email, phone and web addresses open; for a page people read, never the editor. */
  linkContact?: boolean;
  /**
   * Decorate detected skills/roles with data-entity spans + hover affordance
   * for the interactive preview. NEVER set on an instance whose element is
   * passed to exportResumePdf — the spans' underline styling would rasterize
   * into the PDF.
   */
  interactive?: boolean;
  /**
   * Highlights quantified metrics (emerald), weak/passive verbs (amber),
   * and clichés/buzzwords (rose) directly on the résumé canvas.
   */
  xrayMode?: boolean;
  /** Structured direct-edit adapter for the editable studio canvas. */
  editor?: ResumeTemplateEditor | undefined;
}

export const ResumeTemplate = forwardRef<HTMLDivElement, ResumeTemplateProps>(
  function ResumeTemplate(
    {
      mapping,
      focus,
      className = '',
      templateId,
      redactContact = false,
      linkContact = false,
      interactive = false,
      xrayMode = false,
      editor,
    },
    ref,
  ) {
    const { summary, skills, experience, projects, education } = mapping;
    const certifications = certList(mapping.certifications);
    const awards = mapping.awards ?? [];
    const publications = mapping.publications ?? [];
    const languages = mapping.languages ?? [];
    const contact = mapping.contact ?? { name: '', email: '', phone: '', location: '', links: [] };
    const resolvedTemplateId = resolveTemplate(templateId ?? mapping.templateId);
    const t = BASE_THEME;
    // Classic Serif reproduces a hand-set résumé: "a | b" meta lines, category
    // skill lines, one-line education, and one contact line.
    const look = resumeTemplateLook(resolvedTemplateId, mapping.presentation);
    // Hand-set files keep dates in an "a | b | dates" line under each role —
    // Classic Serif's structure, which "Your original" reuses for them.
    const serifLayout = look.dates === 'inline';
    const bulletSpacing = serifLayout ? 'space-y-1' : 'space-y-0.5';
    const highlight = 'resume-template__highlight';
    const entityInteractive = interactive && !editor;
    const hybridInteractive = interactive && Boolean(editor);
    const skillLayout = mapping.presentation?.skillLayout;
    // Skills print as "Category: a, b" lines, as every export prints them,
    // unless Design picked chips or one inline run.
    const skillLines = skillLayout !== 'chips' && skillLayout !== 'inline';
    const sectionOrder = resolveSectionOrder(mapping.presentation?.sectionOrder);
    const hiddenSections = new Set(mapping.presentation?.hiddenSections ?? []);
    const sectionTitle = (section: ResumeSectionId, fallback: string) =>
      mapping.presentation?.sectionTitles?.[section]?.trim() || fallback;
    const fontFamily = mapping.presentation?.fontFamily;
    const sectionStyle = (section: ResumeSectionId): CSSProperties => {
      const style = mapping.presentation?.sectionBulletStyles?.[section];
      const bullet = style && BULLET_GLYPHS[style];
      return {
        textAlign: mapping.presentation?.sectionAlignments?.[section],
        ...(typeof bullet === 'string' ? { '--rs-bullet': JSON.stringify(bullet) } : {}),
      };
    };
    const rootStyle = buildResumeTemplateRootStyle(mapping.presentation, look);

    const visibleSkills = visibleResumeEntries(skills ?? [], editor, (skill) =>
      hasResumeText(skill.name),
    );
    const visibleExperience = visibleResumeEntries(
      experience ?? [],
      editor,
      (entry) =>
        [entry.role, entry.company, entry.start, entry.end, entry.location].some(hasResumeText) ||
        (entry.bullets ?? []).some((bullet) => hasResumeText(bullet.text)),
    );
    const visibleProjects = visibleResumeEntries(
      projects ?? [],
      editor,
      (project) =>
        [project.name, project.role, project.link].some(hasResumeText) ||
        (project.bullets ?? []).some((bullet) => hasResumeText(bullet.text)),
    );
    const visibleEducation = visibleResumeEntries(education ?? [], editor, (item) =>
      [item.degree, item.school, item.start, item.end, item.details, item.location].some(
        hasResumeText,
      ),
    );
    const visibleCertifications = visibleResumeEntries(certifications, editor, (certification) =>
      hasResumeText(certLabel(certification)),
    );
    const visibleAwards = visibleResumeEntries(awards, editor, hasResumeText);
    const visiblePublications = visibleResumeEntries(publications, editor, hasResumeText);
    const visibleLanguages = visibleResumeEntries(languages, editor, hasResumeText);

    return (
      <div
        ref={ref}
        className={`resume-template${entityInteractive || hybridInteractive ? ' resume-template--interactive' : ''}${editor ? ' resume-template--editable' : ''}${xrayMode ? ' resume-template--xray' : ''} mx-auto bg-white text-gray-900 shadow-sm ${t.root} ${className}`}
        style={rootStyle}
        data-resume-font-family={fontFamily || undefined}
        data-resume-line-height={mapping.presentation?.lineHeight || undefined}
        data-resume-page-margin={mapping.presentation?.pageMargin || undefined}
        data-resume-section-spacing={mapping.presentation?.sectionSpacing || undefined}
        // Every template sizes and colours itself through --rs-*/--rt-*.
        data-resume-template={resolvedTemplateId}
        data-rs=""
        data-resume-date-align={look.dates}
        data-rt-layout={look.layout}
        data-rt-header={look.header}
        data-rt-heading={look.heading}
        data-rt-dates={look.dates}
        data-rt-entry={look.entry}
        data-resume-skill-layout={skillLayout || undefined}
        data-resume-xray={xrayMode ? 'true' : undefined}
      >
        <ResumeTemplateHeader
          contact={contact}
          look={look}
          serifLayout={serifLayout}
          headerAlignment={mapping.presentation?.headerAlignment}
          redactContact={redactContact}
          linkContact={linkContact}
          editor={editor}
        />

        <ResumeSections order={sectionOrder} layout={look.layout} sidebar={look.sidebar}>
          {!hiddenSections.has('summary') && (hasResumeText(summary) || editor) && (
            <section
              key="summary"
              data-resume-section-id="summary"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'summary' },
                'Summary section',
              )}
              style={sectionStyle('summary')}
              className={`resume-template__section resume-template__editable-target ${t.sectionMb}${targetClass(editor, { kind: 'section', section: 'summary' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('summary', 'Summary')}
              </h2>
              <p className="resume-template__summary text-sm">
                {editor ? (
                  <>
                    <InlineResumeText
                      value={summary}
                      path={['summary']}
                      target={{ kind: 'section', section: 'summary' }}
                      label="summary"
                      editor={editor}
                      multiline
                      placeholder="Add a professional summary"
                    />
                    {renderEditableXrayBadges(summary, xrayMode, interactive)}
                  </>
                ) : (
                  renderRichText(summary, entityInteractive, xrayMode)
                )}
              </p>
            </section>
          )}

          {!hiddenSections.has('skills') && visibleSkills.length > 0 && (
            <section
              key="skills"
              data-resume-section-id="skills"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'skills' },
                'Skills section',
              )}
              style={sectionStyle('skills')}
              className={`resume-template__section resume-template__editable-target ${t.sectionMb}${targetClass(editor, { kind: 'section', section: 'skills' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('skills', 'Skills')}
              </h2>
              <ResumeTemplateSkillsContent
                visibleSkills={visibleSkills}
                serifLayout={serifLayout}
                skillLines={skillLines}
                skillLayout={skillLayout}
                editor={editor}
                focus={focus}
                entityInteractive={entityInteractive}
                hybridInteractive={hybridInteractive}
                highlight={highlight}
              />
            </section>
          )}

          {!hiddenSections.has('experience') && visibleExperience.length > 0 && (
            <section
              key="experience"
              data-resume-section-id="experience"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'experience' },
                'Experience section',
              )}
              style={sectionStyle('experience')}
              className={`resume-template__section resume-template__editable-target ${t.sectionMb}${targetClass(editor, { kind: 'section', section: 'experience' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('experience', 'Experience')}
              </h2>
              <ResumeTemplateExperienceContent
                visibleExperience={visibleExperience}
                lookEntry={look.entry}
                serifLayout={serifLayout}
                bulletSpacing={bulletSpacing}
                editor={editor}
                focus={focus}
                entityInteractive={entityInteractive}
                hybridInteractive={hybridInteractive}
                interactive={interactive}
                xrayMode={xrayMode}
                highlight={highlight}
              />
            </section>
          )}

          {!hiddenSections.has('projects') && visibleProjects.length > 0 && (
            <section
              key="projects"
              data-resume-section-id="projects"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'projects' },
                'Projects section',
              )}
              style={sectionStyle('projects')}
              className={`resume-template__section resume-template__editable-target ${t.sectionMb}${targetClass(editor, { kind: 'section', section: 'projects' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('projects', 'Projects')}
              </h2>
              <ResumeTemplateProjectsContent
                visibleProjects={visibleProjects}
                serifLayout={serifLayout}
                bulletSpacing={bulletSpacing}
                editor={editor}
                focus={focus}
                entityInteractive={entityInteractive}
                interactive={interactive}
                xrayMode={xrayMode}
                highlight={highlight}
              />
            </section>
          )}

          {!hiddenSections.has('education') && visibleEducation.length > 0 && (
            <section
              key="education"
              data-resume-section-id="education"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'education' },
                'Education section',
              )}
              style={sectionStyle('education')}
              className={`resume-template__section resume-template__editable-target ${t.sectionMb}${targetClass(editor, { kind: 'section', section: 'education' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('education', 'Education')}
              </h2>
              <ResumeTemplateEducationContent
                visibleEducation={visibleEducation}
                lookEntry={look.entry}
                serifLayout={serifLayout}
                editor={editor}
              />
            </section>
          )}

          {!hiddenSections.has('certifications') && visibleCertifications.length > 0 && (
            <section
              key="certifications"
              data-resume-section-id="certifications"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'certifications' },
                'Certifications section',
              )}
              style={sectionStyle('certifications')}
              className={`resume-template__section resume-template__editable-target ${t.sectionMb}${targetClass(editor, { kind: 'section', section: 'certifications' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('certifications', 'Certifications')}
              </h2>
              <ResumeTemplateCertificationsContent
                visibleCertifications={visibleCertifications}
                rawCertifications={mapping.certifications}
                editor={editor}
              />
            </section>
          )}

          {!hiddenSections.has('awards') && visibleAwards.length > 0 && (
            <section
              key="awards"
              data-resume-section-id="awards"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'awards' },
                'Awards section',
              )}
              style={sectionStyle('awards')}
              className={`resume-template__section resume-template__editable-target ${t.sectionMb}${targetClass(editor, { kind: 'section', section: 'awards' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('awards', 'Awards')}
              </h2>
              <ResumeTemplateStringListContent
                section="awards"
                items={visibleAwards}
                itemLabel="Award"
                editor={editor}
              />
            </section>
          )}

          {!hiddenSections.has('publications') && visiblePublications.length > 0 && (
            <section
              key="publications"
              data-resume-section-id="publications"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'publications' },
                'Publications section',
              )}
              style={sectionStyle('publications')}
              className={`resume-template__section resume-template__editable-target ${t.sectionMb}${targetClass(editor, { kind: 'section', section: 'publications' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('publications', 'Publications')}
              </h2>
              <ResumeTemplateStringListContent
                section="publications"
                items={visiblePublications}
                itemLabel="Publication"
                editor={editor}
              />
            </section>
          )}

          {!hiddenSections.has('languages') && visibleLanguages.length > 0 && (
            <section
              key="languages"
              data-resume-section-id="languages"
              {...editableTargetProps(
                editor,
                { kind: 'section', section: 'languages' },
                'Languages section',
              )}
              style={sectionStyle('languages')}
              className={`resume-template__section resume-template__editable-target${targetClass(editor, { kind: 'section', section: 'languages' })}`}
            >
              <h2 className={`resume-template__section-title ${t.sectionTitle}`}>
                {sectionTitle('languages', 'Languages')}
              </h2>
              <ResumeTemplateLanguagesContent visibleLanguages={visibleLanguages} editor={editor} />
            </section>
          )}
        </ResumeSections>
      </div>
    );
  },
);
