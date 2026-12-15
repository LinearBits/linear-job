import { Fragment, forwardRef, type CSSProperties } from 'react';
import { canonicalSkill } from '@jobs/shell/jobs/data/skillSpans';
import { certLabel, certList, type ResumeMapping, type ResumeSectionId } from './data/resumesApi';
import {
  resolveSectionOrder,
  resumeTargetKey,
  type ResumeEditTarget,
  type ResumeTemplateEditor,
} from './customize/editorModel';
import { clampResumeFontScale } from './customize/resumeCanvasConfig';
import { InlineResumeText } from './InlineResumeText';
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
  EntitySpan,
  editableTargetProps,
  fanOutEditor,
  groupSkillsByCategory,
  isInternalSkillCategory,
  joinHeaderItems,
  matchesFocus,
  renderEditableXrayBadges,
  renderRichText,
  renderSkillName,
  ResumeSections,
  resumeTemplateLook,
  targetClass,
  type HeaderItem,
} from './ResumeTemplateParts';
import { joinPresent, tidyResumeText } from '@/platform/api/resumesApi';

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
    blurb: 'The fonts, sizes, colours and rules read from your file',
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
    const headline = tidyResumeText(contact.headline);
    const tagline = tidyResumeText(contact.tagline);
    const highlight = 'resume-template__highlight';
    const entityInteractive = interactive && !editor;
    const hybridInteractive = interactive && Boolean(editor);
    const skillLayout = mapping.presentation?.skillLayout;
    // Skills print as "Category: a, b" lines, as every export prints them,
    // unless Design picked chips or one inline run.
    const skillLines = skillLayout !== 'chips' && skillLayout !== 'inline';
    const accentColor = /^#[0-9a-f]{6}$/i.test(mapping.presentation?.accentColor ?? '')
      ? mapping.presentation?.accentColor
      : undefined;
    const textColor = /^#[0-9a-f]{6}$/i.test(mapping.presentation?.textColor ?? '')
      ? mapping.presentation?.textColor
      : undefined;
    const sectionOrder = resolveSectionOrder(mapping.presentation?.sectionOrder);
    const hiddenSections = new Set(mapping.presentation?.hiddenSections ?? []);
    const sectionTitle = (section: ResumeSectionId, fallback: string) =>
      mapping.presentation?.sectionTitles?.[section]?.trim() || fallback;
    const fontScale = clampResumeFontScale(mapping.presentation?.fontScale);
    const fontFamily = mapping.presentation?.fontFamily;
    const fontStack =
      fontFamily === 'serif'
        ? 'Georgia, Cambria, "Times New Roman", serif'
        : fontFamily === 'mono'
          ? 'ui-monospace, "SFMono-Regular", Consolas, monospace'
          : fontFamily === 'sans'
            ? 'Inter, ui-sans-serif, system-ui, sans-serif'
            : undefined;
    const lineHeight = mapping.presentation?.lineHeight
      ? {
          compact: 1.24,
          comfortable: 1.42,
          relaxed: 1.62,
        }[mapping.presentation.lineHeight]
      : undefined;
    const pagePadding = mapping.presentation?.pageMargin
      ? {
          narrow: '0.42in',
          standard: '0.67in',
          wide: '0.9in',
        }[mapping.presentation.pageMargin]
      : undefined;
    const sectionGap = mapping.presentation?.sectionSpacing
      ? {
          tight: '0.6rem',
          standard: '1rem',
          airy: '1.42rem',
        }[mapping.presentation.sectionSpacing]
      : undefined;
    const sectionStyle = (section: ResumeSectionId): CSSProperties => ({
      ...(mapping.presentation?.sectionAlignments?.[section]
        ? { textAlign: mapping.presentation.sectionAlignments[section] }
        : {}),
    });
    const bodyFace = look.bodyFont ?? fontStack;
    const rootStyle = {
      maxWidth: '8.5in',
      padding: look.vars['--rs-margin'] ?? pagePadding ?? '0.67in',
      ...(look.vars['--rs-line']
        ? { lineHeight: Number(look.vars['--rs-line']) }
        : lineHeight
          ? { lineHeight }
          : {}),
      ...(bodyFace ? { fontFamily: bodyFace } : {}),
      ...look.vars,
      fontSize: look.vars['--rs-body-size'],
      '--resume-font-scale': fontScale,
      ...(sectionGap ? { '--resume-section-gap': sectionGap } : {}),
      ...(accentColor ? { '--resume-accent': accentColor } : {}),
      ...(textColor ? { '--resume-text-color': textColor } : {}),
    } as CSSProperties;
    const headerTarget: ResumeEditTarget = { kind: 'header' };
    // The canvas edits by index, so it sees every entry (blank ones included);
    // a read-only render drops what would print as nothing.
    const visible = <T,>(items: readonly T[], hasContent: (item: T) => boolean) =>
      items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => Boolean(editor) || hasContent(item));
    const hasText = (value: string | null | undefined) => tidyResumeText(value) !== '';
    const linkValues = editor
      ? contact.links?.length > 0
        ? contact.links
        : ['']
      : (contact.links ?? []).map(tidyResumeText).filter(Boolean);
    const contactFields = [
      ['email', contact.email, 'Email'],
      ['phone', contact.phone, 'Phone'],
      ['location', contact.location, 'Location'],
    ] as const;
    const contactOrder = look.contactOrder;
    const orderedContactFields = contactOrder
      ? [...contactFields].sort(
          (a, b) => (contactOrder.indexOf(a[0]) + 1 || 99) - (contactOrder.indexOf(b[0]) + 1 || 99),
        )
      : serifLayout
        ? [...contactFields].reverse()
        : contactFields;
    const contactItems: HeaderItem[] = orderedContactFields
      .filter(([, value]) => editor || tidyResumeText(value))
      .map(([field, value, label]) => ({
        key: field,
        node: editor ? (
          <InlineResumeText
            value={value}
            path={['contact', field]}
            target={headerTarget}
            label={label.toLowerCase()}
            editor={editor}
            placeholder={label}
          />
        ) : (
          tidyResumeText(value)
        ),
      }));
    const linkItems: HeaderItem[] = linkValues.map((link, index) => ({
      key: `link-${index}-${link}`,
      node: editor ? (
        <InlineResumeText
          value={link}
          path={['contact', 'links', index]}
          target={headerTarget}
          label={`link ${index + 1}`}
          editor={editor}
          placeholder="Portfolio or profile link"
        />
      ) : (
        link
      ),
    }));
    // One contact line keeps the links where the file printed them.
    const linksAt = contactOrder?.indexOf('links') ?? -1;
    const oneLineContact =
      linksAt < 0
        ? [...contactItems, ...linkItems]
        : [
            ...contactItems.filter((item) => {
              const at = contactOrder!.indexOf(item.key);
              return at >= 0 && at < linksAt;
            }),
            ...linkItems,
            ...contactItems.filter((item) => {
              const at = contactOrder!.indexOf(item.key);
              return at < 0 || at > linksAt;
            }),
          ];
    const visibleSkills = visible(skills ?? [], (skill) => hasText(skill.name));
    const visibleExperience = visible(
      experience ?? [],
      (entry) =>
        [entry.role, entry.company, entry.start, entry.end, entry.location].some(hasText) ||
        (entry.bullets ?? []).some((bullet) => hasText(bullet.text)),
    );
    const visibleProjects = visible(
      projects ?? [],
      (project) =>
        [project.name, project.role, project.link].some(hasText) ||
        (project.bullets ?? []).some((bullet) => hasText(bullet.text)),
    );
    const visibleEducation = visible(education ?? [], (item) =>
      [item.degree, item.school, item.start, item.end, item.details, item.location].some(hasText),
    );
    const visibleCertifications = visible(certifications, (certification) =>
      hasText(certLabel(certification)),
    );
    const visibleAwards = visible(awards, hasText);
    const visiblePublications = visible(publications, hasText);
    const visibleLanguages = visible(languages, hasText);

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
        <header
          {...editableTargetProps(editor, headerTarget, 'Contact header')}
          className={`resume-template__header resume-template__editable-target ${t.header}${targetClass(editor, headerTarget)}`}
          style={{
            ...((look.headerAlign ?? mapping.presentation?.headerAlignment)
              ? { textAlign: look.headerAlign ?? mapping.presentation?.headerAlignment }
              : {}),
          }}
        >
          {/* An h2: the preview sits inside a page that owns the one h1. */}
          <h2 className={`resume-template__name ${t.name}`}>
            {editor ? (
              <InlineResumeText
                value={contact.name}
                path={['contact', 'name']}
                target={headerTarget}
                label="name"
                editor={editor}
                placeholder="Your Name"
              />
            ) : (
              contact.name || 'Your Name'
            )}
          </h2>
          {(editor || headline) && (
            <p className={`resume-template__headline ${t.headline}`}>
              {editor ? (
                <InlineResumeText
                  value={contact.headline ?? ''}
                  path={['contact', 'headline']}
                  target={headerTarget}
                  label="headline"
                  editor={editor}
                  placeholder="Headline"
                />
              ) : (
                headline
              )}
            </p>
          )}
          {(editor || tagline) && (
            <p className={`resume-template__tagline ${t.tagline}`}>
              {editor ? (
                <InlineResumeText
                  value={contact.tagline ?? ''}
                  path={['contact', 'tagline']}
                  target={headerTarget}
                  label="tagline"
                  editor={editor}
                  placeholder="Tagline"
                />
              ) : (
                tagline
              )}
            </p>
          )}
          {redactContact ? (
            <p className={`resume-template__contact ${t.contact} italic`}>
              Contact details available from the résumé owner
            </p>
          ) : serifLayout || look.contactSeparator ? (
            contactItems.length + linkItems.length > 0 && (
              <p className={`resume-template__contact ${t.contact}`}>
                {joinHeaderItems(oneLineContact, ` ${look.contactSeparator ?? '|'} `)}
              </p>
            )
          ) : (
            <>
              <p className={`resume-template__contact ${t.contact}`}>
                {joinHeaderItems(contactItems, ' · ')}
              </p>
              {linkItems.length > 0 && (
                <p className={`resume-template__links ${t.links}`}>
                  {joinHeaderItems(linkItems, ' · ')}
                </p>
              )}
            </>
          )}
        </header>

        <ResumeSections order={sectionOrder} layout={look.layout} sidebar={look.sidebar}>
          {!hiddenSections.has('summary') && (hasText(summary) || editor) && (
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
              {serifLayout || skillLines ? (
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
                                {...editableTargetProps(
                                  editor,
                                  target,
                                  `Skill · ${skill.name || index + 1}`,
                                )}
                                data-entity={hybridInteractive && canonical ? 'skill' : undefined}
                                data-entity-key={
                                  hybridInteractive && canonical ? canonical : undefined
                                }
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
                                  renderSkillName(name)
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
              ) : (
                <div
                  className={`resume-template__skills flex flex-wrap text-sm ${
                    skillLayout === 'chips'
                      ? 'resume-template__skills--chips gap-1.5'
                      : 'gap-x-3 gap-y-1'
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
                        {...editableTargetProps(
                          editor,
                          target,
                          `Skill · ${skill.name || index + 1}`,
                        )}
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
                            renderSkillName(name)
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
              )}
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
              {visibleExperience.map(({ item: entry, index }) => {
                const target: ResumeEditTarget = { kind: 'item', section: 'experience', index };
                const role = tidyResumeText(entry.role);
                const displayEnd =
                  tidyResumeText(entry.end) ||
                  (entry.current !== false && hasText(entry.start) ? 'Present' : '');
                const companyLine = joinPresent([entry.company, entry.location], ' · ');
                const serifMeta = joinPresent(
                  [entry.company, entry.location, joinPresent([entry.start, displayEnd], ' - ')],
                  ' | ',
                );
                const bullets = visible(entry.bullets ?? [], (bullet) => hasText(bullet.text));
                return (
                  <div
                    key={resumeTargetKey(target)}
                    {...editableTargetProps(
                      editor,
                      target,
                      `Experience · ${entry.role || entry.company || index + 1}`,
                    )}
                    className={
                      'resume-template__entry resume-template__editable-target mb-3 break-inside-avoid' +
                      targetClass(editor, target)
                    }
                  >
                    {look.entry === 'company-first' && !serifLayout ? (
                      // Harvard: firm and place, then the role and its dates.
                      <>
                        <div className="resume-template__entry-line">
                          <span
                            className={`resume-template__company resume-template__firm ${t.company}`}
                          >
                            {editor ? (
                              <InlineResumeText
                                value={entry.company}
                                path={['experience', index, 'company']}
                                target={target}
                                label={`experience ${index + 1} company`}
                                editor={editor}
                                placeholder="Company"
                              />
                            ) : (
                              tidyResumeText(entry.company)
                            )}
                          </span>
                          <span className="resume-template__place">
                            {editor ? (
                              <InlineResumeText
                                value={entry.location ?? ''}
                                path={['experience', index, 'location']}
                                target={target}
                                label={`experience ${index + 1} location`}
                                editor={editor}
                                placeholder="Location"
                              />
                            ) : (
                              tidyResumeText(entry.location)
                            )}
                          </span>
                        </div>
                        <div className="resume-template__entry-line">
                          <span
                            className={`resume-template__role ${t.role}`}
                            data-entity={hybridInteractive && role ? 'title' : undefined}
                            data-entity-key={hybridInteractive && role ? role : undefined}
                          >
                            {editor ? (
                              <InlineResumeText
                                value={entry.role}
                                path={['experience', index, 'role']}
                                target={target}
                                label={`experience ${index + 1} role`}
                                editor={editor}
                                placeholder="Role"
                              />
                            ) : entityInteractive && role ? (
                              <EntitySpan kind="title" entityKey={role}>
                                {role}
                              </EntitySpan>
                            ) : (
                              role
                            )}
                          </span>
                          <span className={`resume-template__dates ${t.dates}`}>
                            {editor ? (
                              <>
                                <InlineResumeText
                                  value={entry.start}
                                  path={['experience', index, 'start']}
                                  target={target}
                                  label={`experience ${index + 1} start date`}
                                  editor={editor}
                                  placeholder="Start"
                                />
                                {' – '}
                                <InlineResumeText
                                  value={entry.end}
                                  path={['experience', index, 'end']}
                                  target={target}
                                  label={`experience ${index + 1} end date`}
                                  editor={editor}
                                  placeholder={entry.current ? 'Present' : 'End'}
                                />
                              </>
                            ) : (
                              joinPresent([entry.start, displayEnd], ' – ')
                            )}
                          </span>
                        </div>
                      </>
                    ) : serifLayout ? (
                      <>
                        {(editor || role) && (
                          <div
                            className={`resume-template__role ${t.role}`}
                            data-entity={hybridInteractive && role ? 'title' : undefined}
                            data-entity-key={hybridInteractive && role ? role : undefined}
                          >
                            {editor ? (
                              <InlineResumeText
                                value={entry.role}
                                path={['experience', index, 'role']}
                                target={target}
                                label={`experience ${index + 1} role`}
                                editor={editor}
                                placeholder="Role"
                              />
                            ) : entityInteractive && role ? (
                              <EntitySpan kind="title" entityKey={role}>
                                {role}
                              </EntitySpan>
                            ) : (
                              role
                            )}
                          </div>
                        )}
                        {editor ? (
                          <div className={`resume-template__company ${t.company}`}>
                            <InlineResumeText
                              value={entry.company}
                              path={['experience', index, 'company']}
                              target={target}
                              label={`experience ${index + 1} company`}
                              editor={editor}
                              placeholder="Company"
                            />
                            {' | '}
                            <InlineResumeText
                              value={entry.location ?? ''}
                              path={['experience', index, 'location']}
                              target={target}
                              label={`experience ${index + 1} location`}
                              editor={editor}
                              placeholder="Location"
                            />
                            {' | '}
                            <InlineResumeText
                              value={entry.start}
                              path={['experience', index, 'start']}
                              target={target}
                              label={`experience ${index + 1} start date`}
                              editor={editor}
                              placeholder="Start"
                            />
                            {' - '}
                            <InlineResumeText
                              value={entry.end}
                              path={['experience', index, 'end']}
                              target={target}
                              label={`experience ${index + 1} end date`}
                              editor={editor}
                              placeholder={entry.current ? 'Present' : 'End'}
                            />
                          </div>
                        ) : serifMeta ? (
                          <div className={`resume-template__company ${t.company}`}>{serifMeta}</div>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <div className="resume-template__entry-head flex justify-between items-baseline">
                          <span
                            className={`resume-template__role ${t.role}`}
                            data-entity={hybridInteractive && role ? 'title' : undefined}
                            data-entity-key={hybridInteractive && role ? role : undefined}
                          >
                            {editor ? (
                              <InlineResumeText
                                value={entry.role}
                                path={['experience', index, 'role']}
                                target={target}
                                label={`experience ${index + 1} role`}
                                editor={editor}
                                placeholder="Role"
                              />
                            ) : entityInteractive && role ? (
                              <EntitySpan kind="title" entityKey={role}>
                                {role}
                              </EntitySpan>
                            ) : (
                              role
                            )}
                          </span>
                          <span className={`resume-template__dates ${t.dates}`}>
                            {editor ? (
                              <>
                                <InlineResumeText
                                  value={entry.start}
                                  path={['experience', index, 'start']}
                                  target={target}
                                  label={`experience ${index + 1} start date`}
                                  editor={editor}
                                  placeholder="Start"
                                />
                                {' – '}
                                <InlineResumeText
                                  value={entry.end}
                                  path={['experience', index, 'end']}
                                  target={target}
                                  label={`experience ${index + 1} end date`}
                                  editor={editor}
                                  placeholder={entry.current ? 'Present' : 'End'}
                                />
                              </>
                            ) : (
                              joinPresent([entry.start, displayEnd], ' – ')
                            )}
                          </span>
                        </div>
                        {editor ? (
                          <div className={`resume-template__company ${t.company}`}>
                            <InlineResumeText
                              value={entry.company}
                              path={['experience', index, 'company']}
                              target={target}
                              label={`experience ${index + 1} company`}
                              editor={editor}
                              placeholder="Company"
                            />
                            {' · '}
                            <InlineResumeText
                              value={entry.location ?? ''}
                              path={['experience', index, 'location']}
                              target={target}
                              label={`experience ${index + 1} location`}
                              editor={editor}
                              placeholder="Location"
                            />
                          </div>
                        ) : companyLine ? (
                          <div className={`resume-template__company ${t.company}`}>
                            {companyLine}
                          </div>
                        ) : null}
                      </>
                    )}
                    {bullets.length > 0 && (
                      <ul
                        className={`resume-template__bullets mt-1 list-disc pl-5 text-sm ${bulletSpacing}`}
                      >
                        {bullets.map(({ item: bullet, index: bulletIndex }) => {
                          const bulletTarget: ResumeEditTarget = {
                            kind: 'bullet',
                            section: 'experience',
                            index,
                            bulletIndex,
                          };
                          return (
                            <li
                              key={resumeTargetKey(bulletTarget)}
                              {...editableTargetProps(
                                editor,
                                bulletTarget,
                                `Experience bullet ${bulletIndex + 1}`,
                              )}
                              className={`resume-template__editable-target ${matchesFocus(bullet.tags, bullet.text, focus) ? highlight : ''}${targetClass(editor, bulletTarget)}`}
                            >
                              {editor ? (
                                <>
                                  <InlineResumeText
                                    value={bullet.text}
                                    path={['experience', index, 'bullets', bulletIndex, 'text']}
                                    target={bulletTarget}
                                    label={`experience bullet ${bulletIndex + 1}`}
                                    editor={editor}
                                    multiline
                                    placeholder="Achievement"
                                  />
                                  {renderEditableXrayBadges(bullet.text, xrayMode, interactive)}
                                </>
                              ) : (
                                renderRichText(bullet.text, entityInteractive, xrayMode)
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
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
              {visibleProjects.map(({ item: project, index }) => {
                const target: ResumeEditTarget = { kind: 'item', section: 'projects', index };
                const projectLink = tidyResumeText(project.link);
                const projectName = tidyResumeText(project.name);
                const projectRole = tidyResumeText(project.role);
                const projectTags = (project.tags ?? []).map(tidyResumeText).filter(Boolean);
                const projectMeta = serifLayout
                  ? joinPresent([projectLink, projectTags.join(', ')], ' | ')
                  : projectLink;
                const roleSeparator = serifLayout ? ' | ' : ' · ';
                const bullets = visible(project.bullets ?? [], (bullet) => hasText(bullet.text));
                return (
                  <div
                    key={resumeTargetKey(target)}
                    {...editableTargetProps(
                      editor,
                      target,
                      `Project · ${project.name || index + 1}`,
                    )}
                    className={
                      'resume-template__entry resume-template__editable-target mb-2 break-inside-avoid' +
                      targetClass(editor, target)
                    }
                  >
                    <div className={`resume-template__project-name ${t.role}`}>
                      {editor ? (
                        <>
                          <InlineResumeText
                            value={project.name}
                            path={['projects', index, 'name']}
                            target={target}
                            label={`project ${index + 1} name`}
                            editor={editor}
                            placeholder="Project name"
                          />
                          <span
                            className={`resume-template__project-role${serifLayout ? '' : ' font-normal'}`}
                          >
                            {roleSeparator}
                            <InlineResumeText
                              value={project.role ?? ''}
                              path={['projects', index, 'role']}
                              target={target}
                              label={`project ${index + 1} role`}
                              editor={editor}
                              placeholder="Role"
                            />
                          </span>
                        </>
                      ) : (
                        <>
                          {projectName}
                          {projectRole ? (
                            <span
                              className={`resume-template__project-role${serifLayout ? '' : ' font-normal'}`}
                            >
                              {projectName ? roleSeparator : null}
                              {projectRole}
                            </span>
                          ) : null}
                        </>
                      )}
                    </div>
                    {(editor || projectMeta) && (
                      <div className={`resume-template__dates ${t.dates}`}>
                        {editor ? (
                          <>
                            <InlineResumeText
                              value={project.link ?? ''}
                              path={['projects', index, 'link']}
                              target={target}
                              label={`project ${index + 1} link`}
                              editor={editor}
                              placeholder="Project link"
                            />
                            {serifLayout && projectTags.length > 0
                              ? ` | ${projectTags.join(', ')}`
                              : null}
                          </>
                        ) : (
                          projectMeta
                        )}
                      </div>
                    )}
                    {bullets.length > 0 && (
                      <ul
                        className={`resume-template__bullets mt-0.5 list-disc pl-5 text-sm ${bulletSpacing}`}
                      >
                        {bullets.map(({ item: bullet, index: bulletIndex }) => {
                          const bulletTarget: ResumeEditTarget = {
                            kind: 'bullet',
                            section: 'projects',
                            index,
                            bulletIndex,
                          };
                          return (
                            <li
                              key={resumeTargetKey(bulletTarget)}
                              {...editableTargetProps(
                                editor,
                                bulletTarget,
                                `Project bullet ${bulletIndex + 1}`,
                              )}
                              className={`resume-template__editable-target ${matchesFocus(bullet.tags, bullet.text, focus) ? highlight : ''}${targetClass(editor, bulletTarget)}`}
                            >
                              {editor ? (
                                <>
                                  <InlineResumeText
                                    value={bullet.text}
                                    path={['projects', index, 'bullets', bulletIndex, 'text']}
                                    target={bulletTarget}
                                    label={`project bullet ${bulletIndex + 1}`}
                                    editor={editor}
                                    multiline
                                    placeholder="Project achievement"
                                  />
                                  {renderEditableXrayBadges(bullet.text, xrayMode, interactive)}
                                </>
                              ) : (
                                renderRichText(bullet.text, entityInteractive, xrayMode)
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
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
              {visibleEducation.map(({ item, index }) => {
                const target: ResumeEditTarget = { kind: 'item', section: 'education', index };
                const educationMeta = joinPresent(
                  [joinPresent([item.start, item.end], ' – '), item.details, item.location],
                  ' · ',
                );
                const degree = tidyResumeText(item.degree);
                const serifRest = joinPresent(
                  [item.school, item.location, joinPresent([item.start, item.end], ' - ')],
                  ' | ',
                );
                return (
                  <div
                    key={resumeTargetKey(target)}
                    {...editableTargetProps(
                      editor,
                      target,
                      `Education · ${item.degree || item.school || index + 1}`,
                    )}
                    className={
                      `resume-template__entry resume-template__editable-target ${serifLayout ? 'mb-1' : 'mb-2'} text-sm break-inside-avoid` +
                      targetClass(editor, target)
                    }
                  >
                    {look.entry === 'company-first' && !serifLayout ? (
                      // Harvard: the school and its place, then the degree and dates.
                      <>
                        <div className="resume-template__entry-line">
                          <span
                            className={`resume-template__company resume-template__firm ${t.company}`}
                          >
                            {editor ? (
                              <InlineResumeText
                                value={item.school}
                                path={['education', index, 'school']}
                                target={target}
                                label={`education ${index + 1} school`}
                                editor={editor}
                                placeholder="School"
                              />
                            ) : (
                              tidyResumeText(item.school)
                            )}
                          </span>
                          <span className="resume-template__place">
                            {editor ? (
                              <InlineResumeText
                                value={item.location ?? ''}
                                path={['education', index, 'location']}
                                target={target}
                                label={`education ${index + 1} location`}
                                editor={editor}
                                placeholder="Location"
                              />
                            ) : (
                              tidyResumeText(item.location)
                            )}
                          </span>
                        </div>
                        <div className="resume-template__entry-line">
                          <span className={`resume-template__role ${t.role}`}>
                            {editor ? (
                              <InlineResumeText
                                value={item.degree}
                                path={['education', index, 'degree']}
                                target={target}
                                label={`education ${index + 1} degree`}
                                editor={editor}
                                placeholder="Degree"
                              />
                            ) : (
                              degree
                            )}
                          </span>
                          <span className={`resume-template__dates ${t.dates}`}>
                            {editor ? (
                              <>
                                <InlineResumeText
                                  value={item.start}
                                  path={['education', index, 'start']}
                                  target={target}
                                  label={`education ${index + 1} start date`}
                                  editor={editor}
                                  placeholder="Start"
                                />
                                {' – '}
                                <InlineResumeText
                                  value={item.end}
                                  path={['education', index, 'end']}
                                  target={target}
                                  label={`education ${index + 1} end date`}
                                  editor={editor}
                                  placeholder="End"
                                />
                              </>
                            ) : (
                              joinPresent([item.start, item.end], ' - ')
                            )}
                          </span>
                        </div>
                        {editor || hasText(item.details) ? (
                          <div className={`resume-template__dates ${t.dates}`}>
                            {editor ? (
                              <InlineResumeText
                                value={item.details}
                                path={['education', index, 'details']}
                                target={target}
                                label={`education ${index + 1} details`}
                                editor={editor}
                                placeholder="Details"
                              />
                            ) : (
                              tidyResumeText(item.details)
                            )}
                          </div>
                        ) : null}
                      </>
                    ) : serifLayout ? (
                      <>
                        <p className="resume-template__education-line">
                          {editor ? (
                            <>
                              <strong className="resume-template__education-degree">
                                <InlineResumeText
                                  value={item.degree}
                                  path={['education', index, 'degree']}
                                  target={target}
                                  label={`education ${index + 1} degree`}
                                  editor={editor}
                                  placeholder="Degree"
                                />
                              </strong>
                              {' | '}
                              <InlineResumeText
                                value={item.school}
                                path={['education', index, 'school']}
                                target={target}
                                label={`education ${index + 1} school`}
                                editor={editor}
                                placeholder="School"
                              />
                              {' | '}
                              <InlineResumeText
                                value={item.location ?? ''}
                                path={['education', index, 'location']}
                                target={target}
                                label={`education ${index + 1} location`}
                                editor={editor}
                                placeholder="Location"
                              />
                              {' | '}
                              {hasText(item.start) ? (
                                <>
                                  <InlineResumeText
                                    value={item.start}
                                    path={['education', index, 'start']}
                                    target={target}
                                    label={`education ${index + 1} start date`}
                                    editor={editor}
                                    placeholder="Start"
                                  />
                                  {' - '}
                                </>
                              ) : null}
                              <InlineResumeText
                                value={item.end}
                                path={['education', index, 'end']}
                                target={target}
                                label={`education ${index + 1} end date`}
                                editor={editor}
                                placeholder="Year"
                              />
                            </>
                          ) : (
                            <>
                              {degree ? (
                                <strong className="resume-template__education-degree">
                                  {degree}
                                </strong>
                              ) : null}
                              {degree && serifRest ? ' | ' : null}
                              {serifRest}
                            </>
                          )}
                        </p>
                        {hasText(item.details) ? (
                          <div className={`resume-template__dates ${t.dates}`}>
                            {editor ? (
                              <InlineResumeText
                                value={item.details}
                                path={['education', index, 'details']}
                                target={target}
                                label={`education ${index + 1} details`}
                                editor={editor}
                                placeholder="Details"
                              />
                            ) : (
                              tidyResumeText(item.details)
                            )}
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <div className={`resume-template__education-title ${t.role}`}>
                          {editor ? (
                            <>
                              <InlineResumeText
                                value={item.degree}
                                path={['education', index, 'degree']}
                                target={target}
                                label={`education ${index + 1} degree`}
                                editor={editor}
                                placeholder="Degree"
                              />
                              {' — '}
                              <InlineResumeText
                                value={item.school}
                                path={['education', index, 'school']}
                                target={target}
                                label={`education ${index + 1} school`}
                                editor={editor}
                                placeholder="School"
                              />
                            </>
                          ) : (
                            joinPresent([item.degree, item.school], ' — ')
                          )}
                        </div>
                        {editor ? (
                          <div className={`resume-template__dates ${t.dates}`}>
                            <InlineResumeText
                              value={item.start}
                              path={['education', index, 'start']}
                              target={target}
                              label={`education ${index + 1} start date`}
                              editor={editor}
                              placeholder="Start"
                            />
                            {' – '}
                            <InlineResumeText
                              value={item.end}
                              path={['education', index, 'end']}
                              target={target}
                              label={`education ${index + 1} end date`}
                              editor={editor}
                              placeholder="End"
                            />
                            {' · '}
                            <InlineResumeText
                              value={item.details}
                              path={['education', index, 'details']}
                              target={target}
                              label={`education ${index + 1} details`}
                              editor={editor}
                              placeholder="Details"
                            />
                            {' · '}
                            <InlineResumeText
                              value={item.location ?? ''}
                              path={['education', index, 'location']}
                              target={target}
                              label={`education ${index + 1} location`}
                              editor={editor}
                              placeholder="Location"
                            />
                          </div>
                        ) : educationMeta ? (
                          <div className={`resume-template__dates ${t.dates}`}>{educationMeta}</div>
                        ) : null}
                      </>
                    )}
                  </div>
                );
              })}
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
              <ul className="resume-template__bullets list-disc pl-5 text-sm">
                {visibleCertifications.map(({ item: certification, index }) => {
                  const target: ResumeEditTarget = {
                    kind: 'item',
                    section: 'certifications',
                    index,
                  };
                  const raw = mapping.certifications[index];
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
              <ul className="resume-template__bullets list-disc pl-5 text-sm">
                {visibleAwards.map(({ item: award, index }) => {
                  const target: ResumeEditTarget = { kind: 'item', section: 'awards', index };
                  return (
                    <li
                      key={resumeTargetKey(target)}
                      {...editableTargetProps(editor, target, `Award ${index + 1}`)}
                      className={`resume-template__editable-target${targetClass(editor, target)}`}
                    >
                      {editor ? (
                        <InlineResumeText
                          value={award}
                          path={['awards', index]}
                          target={target}
                          label={`award ${index + 1}`}
                          editor={editor}
                          placeholder="Award"
                        />
                      ) : (
                        tidyResumeText(award)
                      )}
                    </li>
                  );
                })}
              </ul>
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
              <ul className="resume-template__bullets list-disc pl-5 text-sm">
                {visiblePublications.map(({ item: publication, index }) => {
                  const target: ResumeEditTarget = {
                    kind: 'item',
                    section: 'publications',
                    index,
                  };
                  return (
                    <li
                      key={resumeTargetKey(target)}
                      {...editableTargetProps(editor, target, `Publication ${index + 1}`)}
                      className={`resume-template__editable-target${targetClass(editor, target)}`}
                    >
                      {editor ? (
                        <InlineResumeText
                          value={publication}
                          path={['publications', index]}
                          target={target}
                          label={`publication ${index + 1}`}
                          editor={editor}
                          placeholder="Publication"
                        />
                      ) : (
                        tidyResumeText(publication)
                      )}
                    </li>
                  );
                })}
              </ul>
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
            </section>
          )}
        </ResumeSections>
      </div>
    );
  },
);
