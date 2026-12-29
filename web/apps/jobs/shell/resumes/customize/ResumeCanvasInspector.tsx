import { useEffect, useState } from 'react';
import {
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  Layers3Icon,
  PaletteIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldCheckIcon,
  XIcon,
} from 'lucide-react';
import { Tabs } from '@linearbits/sdk/ui';
import {
  RESUME_SECTION_IDS,
  type ResumeMapping,
  type ResumePresentation,
  type ResumeSectionId,
} from '../data/resumesApi';
import { strengthLabel } from '@/lib/resume/resumeGrade';
import { isResumeSectionPopulated, sectionLabel } from './editorModel';
import {
  DEFAULT_RESUME_PRESENTATION,
  RESUME_COLOR_PRESETS,
  RESUME_FONT_OPTIONS,
  RESUME_HEADING_STYLE_OPTIONS,
  RESUME_LINE_HEIGHT_OPTIONS,
  RESUME_MARGIN_OPTIONS,
  RESUME_SECTION_SPACING_OPTIONS,
  RESUME_SKILL_LAYOUT_OPTIONS,
  clampResumeFontScale,
} from './resumeCanvasConfig';
import { availableResumeTemplates, resolveTemplate } from '../ResumeTemplate';
import { BULLET_SECTIONS } from '../sectionBullets';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';

export type ResumeInspectorTab = 'design' | 'sections' | 'review';

const INSPECTOR_TABS = [
  ['design', PaletteIcon, 'Design'],
  ['sections', Layers3Icon, 'Sections'],
  ['review', ShieldCheckIcon, 'Review'],
] as const;

function defaultSectionTitle(section: ResumeSectionId): string {
  return section === 'certifications'
    ? 'Certifications'
    : section.charAt(0).toUpperCase() + section.slice(1);
}

export interface ResumeReviewSummary {
  score: number;
  wordCount: number;
  bulletCount: number;
  populatedSectionCount: number;
  estimatedPages: number;
  issues: readonly string[];
  checklist: readonly {
    id: string;
    label: string;
    passed: boolean;
    detail: string;
  }[];
}

export interface ResumeFindMatch {
  path: readonly (string | number)[];
  label: string;
  preview: string;
  /** Offsets of the first hit inside the field, and how many hits it holds. */
  start?: number;
  end?: number;
  count?: number;
}

interface ResumeCanvasInspectorProps {
  mapping: ResumeMapping;
  tab: ResumeInspectorTab;
  review: ResumeReviewSummary;
  searchQuery: string;
  searchMatches: readonly ResumeFindMatch[];
  onTabChange: (tab: ResumeInspectorTab) => void;
  onClose: () => void;
  onPresentationChange: (patch: Partial<ResumePresentation>) => void;
  onResetDesign: () => void;
  onAddSectionContent: (section: ResumeSectionId) => void;
  onSectionVisibilityChange: (section: ResumeSectionId, visible: boolean) => void;
  onSectionTitleChange: (section: ResumeSectionId, title: string) => void;
  onSearchChange: (query: string) => void;
  onFocusMatch: (match: ResumeFindMatch) => void;
  onTemplateChange?: ((templateId: string) => void) | undefined;
}

function SectionTitleEditor({
  section,
  value,
  onCommit,
}: {
  section: ResumeSectionId;
  value: string;
  onCommit: (value: string) => void;
}) {
  return (
    <input
      key={`${section}:${value}`}
      type="text"
      defaultValue={value}
      aria-label={`Rename ${sectionLabel(section)} section`}
      onBlur={(event) => onCommit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.currentTarget.value = value;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function DesignChoice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="resume-inspector__field">
      <span>{label}</span>
      <JobsSegmented
        label={label}
        size="sm"
        fill
        value={value}
        options={options.map((option) => ({ id: option.value, label: option.label }))}
        onChange={onChange}
      />
    </div>
  );
}

function TypeScaleSlider({
  value,
  onCommit,
}: {
  value: number | undefined;
  onCommit: (value: number) => void;
}) {
  const persistedPercent = Math.round(clampResumeFontScale(value) * 100);
  const [draftPercent, setDraftPercent] = useState(persistedPercent);

  useEffect(() => setDraftPercent(persistedPercent), [persistedPercent]);

  const commit = () => {
    if (draftPercent !== persistedPercent) onCommit(draftPercent / 100);
  };

  return (
    <label className="resume-inspector__range">
      <span>
        Type scale
        <output aria-label={`Type scale ${draftPercent}`}>{draftPercent}%</output>
      </span>
      <input
        type="range"
        min="85"
        max="120"
        step="1"
        value={draftPercent}
        aria-label="Type scale"
        onChange={(event) => setDraftPercent(Number(event.target.value))}
        onBlur={commit}
        onPointerUp={commit}
        onKeyUp={commit}
      />
    </label>
  );
}

export function ResumeCanvasInspector({
  mapping,
  tab,
  review,
  searchQuery,
  searchMatches,
  onTabChange,
  onClose,
  onPresentationChange,
  onResetDesign,
  onAddSectionContent,
  onSectionVisibilityChange,
  onSectionTitleChange,
  onSearchChange,
  onFocusMatch,
  onTemplateChange,
}: ResumeCanvasInspectorProps) {
  const presentation = mapping.presentation ?? {};
  const activeTemplate = resolveTemplate(mapping.templateId);
  const hiddenSections = new Set(presentation.hiddenSections ?? []);
  return (
    <aside className="resume-inspector" aria-label="Résumé editor inspector">
      <div className="resume-inspector__header">
        <div>
          <strong>Résumé Studio</strong>
          <span>Design, structure, and quality in one place</span>
        </div>
        <button tabIndex={0} type="button" onClick={onClose} aria-label="Close résumé inspector">
          <XIcon />
        </button>
      </div>

      <Tabs
        unstyled
        idPrefix="resume-inspector"
        aria-label="Inspector panels"
        className="resume-inspector__tabs"
        value={tab}
        onChange={onTabChange}
        items={INSPECTOR_TABS.map(([id, Icon, label]) => ({
          id,
          label,
          icon: <Icon aria-hidden />,
        }))}
      />

      <div className="resume-inspector__body">
        {tab === 'design' && (
          <div
            id="resume-inspector-panel-design"
            className="resume-inspector__stack"
            role="tabpanel"
            aria-labelledby="resume-inspector-tab-design"
          >
            {onTemplateChange && (
              <section className="resume-inspector__section">
                <div className="resume-inspector__section-heading">
                  <div>
                    <strong>Template gallery</strong>
                    <span>
                      {availableResumeTemplates(mapping).length} ATS-safe, high-signal layouts
                    </span>
                  </div>
                </div>
                <div
                  className="resume-inspector__templates grid grid-cols-2 gap-1.5"
                  role="group"
                  aria-label="Template gallery"
                >
                  {availableResumeTemplates(mapping).map((tpl) => {
                    const isSelected = activeTemplate === tpl.id;
                    return (
                      <button
                        tabIndex={0}
                        key={tpl.id}
                        type="button"
                        aria-label={`Use ${tpl.label} template`}
                        aria-pressed={isSelected}
                        onClick={() => onTemplateChange(tpl.id)}
                        className={`flex flex-col items-start rounded-md border bg-[var(--surface)] p-2 text-left transition-colors ${
                          isSelected
                            ? 'border-[color-mix(in_oklab,var(--text)_45%,var(--border))] text-ink'
                            : 'border-[var(--jobs-hairline)] text-ink2 hover:border-[color-mix(in_oklab,var(--text)_22%,var(--border))]'
                        }`}
                      >
                        <span className="flex w-full items-center justify-between text-xs font-medium">
                          {tpl.label}
                          {isSelected && <CheckIcon className="h-3.5 w-3.5 text-ink2" />}
                        </span>
                        <small className="mt-0.5 text-[12px] leading-tight text-ink3">
                          {tpl.blurb}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            <section className="resume-inspector__section">
              <div className="resume-inspector__section-heading">
                <div>
                  <strong>Color systems</strong>
                  <span>Curated, contrast-safe combinations</span>
                </div>
              </div>
              <div className="resume-inspector__palettes">
                {RESUME_COLOR_PRESETS.map((preset) => {
                  const active =
                    presentation.accentColor === preset.accentColor &&
                    presentation.textColor === preset.textColor;
                  return (
                    <button
                      tabIndex={0}
                      key={preset.id}
                      type="button"
                      aria-label={`Use ${preset.label} colors`}
                      aria-pressed={active}
                      onClick={() =>
                        onPresentationChange({
                          accentColor: preset.accentColor,
                          textColor: preset.textColor,
                        })
                      }
                    >
                      <span style={{ background: preset.accentColor }} />
                      <span style={{ background: preset.textColor }} />
                      <small>{preset.label}</small>
                      {active && <CheckIcon />}
                    </button>
                  );
                })}
              </div>
              <div className="resume-inspector__color-row">
                <label>
                  <span>Accent</span>
                  <input
                    type="color"
                    value={presentation.accentColor ?? DEFAULT_RESUME_PRESENTATION.accentColor}
                    onChange={(event) => onPresentationChange({ accentColor: event.target.value })}
                  />
                </label>
                <label>
                  <span>Text</span>
                  <input
                    type="color"
                    value={presentation.textColor ?? DEFAULT_RESUME_PRESENTATION.textColor}
                    onChange={(event) => onPresentationChange({ textColor: event.target.value })}
                  />
                </label>
              </div>
            </section>

            <section className="resume-inspector__section">
              <div className="resume-inspector__field">
                <label htmlFor="resume-font-family">Typography</label>
                <select
                  id="resume-font-family"
                  value={presentation.fontFamily ?? DEFAULT_RESUME_PRESENTATION.fontFamily}
                  onChange={(event) =>
                    onPresentationChange({
                      fontFamily: event.target.value as ResumePresentation['fontFamily'],
                    })
                  }
                >
                  {RESUME_FONT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label} — {option.description}
                    </option>
                  ))}
                </select>
              </div>

              <TypeScaleSlider
                value={presentation.fontScale}
                onCommit={(fontScale) => onPresentationChange({ fontScale })}
              />

              <DesignChoice
                label="Line height"
                value={presentation.lineHeight ?? DEFAULT_RESUME_PRESENTATION.lineHeight}
                options={RESUME_LINE_HEIGHT_OPTIONS}
                onChange={(lineHeight) => onPresentationChange({ lineHeight })}
              />
              <DesignChoice
                label="Page margins"
                value={presentation.pageMargin ?? DEFAULT_RESUME_PRESENTATION.pageMargin}
                options={RESUME_MARGIN_OPTIONS}
                onChange={(pageMargin) => onPresentationChange({ pageMargin })}
              />
              <DesignChoice
                label="Section spacing"
                value={presentation.sectionSpacing ?? DEFAULT_RESUME_PRESENTATION.sectionSpacing}
                options={RESUME_SECTION_SPACING_OPTIONS}
                onChange={(sectionSpacing) => onPresentationChange({ sectionSpacing })}
              />
              <DesignChoice
                label="Heading style"
                value={presentation.headingStyle ?? DEFAULT_RESUME_PRESENTATION.headingStyle}
                options={RESUME_HEADING_STYLE_OPTIONS}
                onChange={(headingStyle) => onPresentationChange({ headingStyle })}
              />
              <DesignChoice
                label="Skill layout"
                value={presentation.skillLayout ?? DEFAULT_RESUME_PRESENTATION.skillLayout}
                options={RESUME_SKILL_LAYOUT_OPTIONS}
                onChange={(skillLayout) => onPresentationChange({ skillLayout })}
              />
            </section>

            <button
              tabIndex={0}
              type="button"
              className="resume-inspector__reset"
              onClick={onResetDesign}
            >
              <RotateCcwIcon />
              Reset visual design
            </button>
          </div>
        )}

        {tab === 'sections' && (
          <div
            id="resume-inspector-panel-sections"
            className="resume-inspector__stack"
            role="tabpanel"
            aria-labelledby="resume-inspector-tab-sections"
          >
            <p className="resume-inspector__hint">
              Rename, hide, restore, or add content without losing your existing information.
            </p>
            <div className="resume-inspector__section-list">
              {RESUME_SECTION_IDS.map((section) => {
                const populated = isResumeSectionPopulated(mapping, section);
                const visible = !hiddenSections.has(section);
                const title = presentation.sectionTitles?.[section] ?? defaultSectionTitle(section);
                return (
                  <article key={section}>
                    <button
                      tabIndex={0}
                      type="button"
                      className="resume-inspector__visibility"
                      onClick={() => onSectionVisibilityChange(section, !visible)}
                      aria-label={`${visible ? 'Hide' : 'Show'} ${sectionLabel(section)} section`}
                      aria-pressed={visible}
                    >
                      {visible ? <EyeIcon /> : <EyeOffIcon />}
                    </button>
                    <div>
                      <SectionTitleEditor
                        section={section}
                        value={title}
                        onCommit={(value) => onSectionTitleChange(section, value)}
                      />
                      <span>
                        {populated ? 'Content ready' : 'Empty section'}
                        {!visible ? ' · hidden' : ''}
                      </span>
                    </div>
                    <button
                      tabIndex={0}
                      type="button"
                      className="resume-inspector__add"
                      onClick={() => onAddSectionContent(section)}
                      aria-label={`Add ${sectionLabel(section)} content`}
                    >
                      <PlusIcon />
                    </button>
                    {BULLET_SECTIONS.includes(section) && (
                      <label className="resume-inspector__bullet-style">
                        Bullets
                        <select
                          aria-label={`${sectionLabel(section)} bullet style`}
                          value={presentation.sectionBulletStyles?.[section] ?? ''}
                          onChange={(event) => {
                            const styles = { ...presentation.sectionBulletStyles };
                            const value = event.currentTarget.value;
                            if (value === 'round' || value === 'square' || value === 'dash') {
                              styles[section] = value;
                            } else {
                              delete styles[section];
                            }
                            onPresentationChange({
                              sectionBulletStyles: Object.keys(styles).length ? styles : undefined,
                            });
                          }}
                        >
                          <option value="">Template default</option>
                          <option value="round">• Round</option>
                          <option value="square">▪ Square</option>
                          <option value="dash">– Dash</option>
                        </select>
                      </label>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'review' && (
          <div
            id="resume-inspector-panel-review"
            className="resume-inspector__stack"
            role="tabpanel"
            aria-labelledby="resume-inspector-tab-review"
          >
            <section className="resume-inspector__score">
              <div
                className="resume-inspector__score-ring"
                style={{ '--resume-score': `${review.score * 3.6}deg` } as React.CSSProperties}
                aria-label={`Strength ${review.score} out of 100`}
              >
                <strong>{review.score}</strong>
                <span>Strength</span>
              </div>
              <div>
                <strong>{strengthLabel(review.score)}</strong>
                <span>{review.issues[0] ?? 'No blocking issues detected.'}</span>
              </div>
            </section>

            <div className="resume-inspector__metrics">
              <div>
                <strong>{review.wordCount}</strong>
                <span>words</span>
              </div>
              <div>
                <strong>{review.bulletCount}</strong>
                <span>bullets</span>
              </div>
              <div>
                <strong>{review.populatedSectionCount}</strong>
                <span>sections</span>
              </div>
              <div>
                <strong>{review.estimatedPages}</strong>
                <span>est. pages</span>
              </div>
            </div>

            <label className="resume-inspector__search">
              <SearchIcon />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder="Find any résumé text"
                aria-label="Find résumé text"
              />
              {searchQuery && <span>{searchMatches.length}</span>}
            </label>
            {searchQuery && (
              <div className="resume-inspector__matches" aria-live="polite">
                {searchMatches.length > 0 ? (
                  searchMatches.slice(0, 12).map((match, index) => (
                    <button
                      tabIndex={0}
                      key={`${match.path.join('.')}:${index}`}
                      type="button"
                      onClick={() => onFocusMatch(match)}
                    >
                      <strong>
                        {match.label}
                        {(match.count ?? 1) > 1 ? ` · ${match.count} hits` : ''}
                      </strong>
                      <span>{match.preview}</span>
                    </button>
                  ))
                ) : (
                  <p>No matching text</p>
                )}
              </div>
            )}

            <section className="resume-inspector__checklist">
              <strong>Quality checklist</strong>
              {review.checklist.map((item) => (
                <div key={item.id} data-passed={item.passed}>
                  <span>{item.passed ? <CheckIcon /> : '!'}</span>
                  <div>
                    <strong>{item.label}</strong>
                    {/* `detail` is remediation copy — only meaningful while the check fails. */}
                    {!item.passed && <small>{item.detail}</small>}
                  </div>
                </div>
              ))}
            </section>

            {review.issues.length > 1 && (
              <section className="resume-inspector__issues">
                <strong>Recommended next moves</strong>
                <ol>
                  {review.issues.slice(0, 5).map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
