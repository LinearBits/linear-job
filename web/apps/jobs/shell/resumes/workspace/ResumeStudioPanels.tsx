import { memo, useDeferredValue, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  AlignCenter,
  AlignLeft,
  Check,
  ChevronRight,
  FileScan,
  Loader2,
  RotateCcw,
  Wand2,
} from 'lucide-react';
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
} from '../customize/resumeCanvasConfig';
import type { ResumeMapping, ResumePresentation } from '../data/resumesApi';
import {
  ResumeTemplate,
  availableResumeTemplates,
  resolveTemplate,
  type ResumeTemplateCategory,
  type ResumeTemplateId,
} from '../ResumeTemplate';
import { hasSourceStyle } from '../source/originalTemplate';
import { describeSourceStyle } from '../source/sourceReport';

const FIELD_CLS =
  'h-8 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink transition focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
const LABEL_CLS = 'mb-1 block text-[length:var(--fs-xs)] font-medium text-ink3';

const TEMPLATE_CATEGORIES: readonly { id: ResumeTemplateCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'classic', label: 'Classic' },
  { id: 'modern', label: 'Modern' },
  { id: 'executive', label: 'Executive' },
  { id: 'technical', label: 'Technical' },
  { id: 'creative', label: 'Creative' },
];

/** What a template's structure means on the page, for the gallery tile. */
const LAYOUT_NOTES: Partial<Record<ResumeTemplateId, string>> = {
  product: 'Side panel',
  atlas: 'Side panel',
  cascade: 'Side panel',
  editorial: 'Margin titles',
  swiss: 'Margin titles',
  academic: 'Dates column',
  timeline: 'Timeline',
  horizon: 'Header band',
  faang: 'Split header',
  ivy: 'Harvard entries',
};

/**
 * One titled section of a studio dock panel: a title row, then its content —
 * no box. `collapsible` turns the title into a disclosure: closed, the row
 * keeps a one-line `summary` (a count, the current pick) so the panel reads as
 * a short list of sections and the details open on demand.
 */
export function StudioCard({
  title,
  aside,
  children,
  collapsible = false,
  defaultOpen = true,
  summary,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** Shown on the title row while the section is closed. */
  summary?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  // A section that starts closed for lack of content opens once content arrives.
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);
  if (!collapsible) {
    return (
      <section className="resume-studio-card">
        <h3 className="resume-studio-card__title">
          <span className="min-w-0 flex-1">{title}</span>
          {aside}
        </h3>
        {children}
      </section>
    );
  }
  return (
    <section className="resume-studio-card" data-collapsible="" data-open={open || undefined}>
      <h3 className="resume-studio-card__title">
        <button
          type="button"
          className="resume-studio-card__toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRight className="resume-studio-card__chevron" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {!open && summary !== undefined && summary !== null ? (
            <span className="resume-studio-card__summary">{summary}</span>
          ) : null}
        </button>
        {open ? aside : null}
      </h3>
      {open ? (
        <div id={bodyId} className="resume-studio-card__body">
          {children}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The top of the résumé drawn in one template, scaled to the tile's width.
 * Memoised and fed a deferred mapping: a keystroke re-renders the page now and
 * the tiles' full résumés in the background.
 */
const TemplateThumb = memo(function TemplateThumb({
  mapping,
  templateId,
}: {
  mapping: ResumeMapping;
  templateId: ResumeTemplateId;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.2);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setScale(entry.contentRect.width / 816);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="resume-template-tile__thumb" aria-hidden="true">
      <div className="resume-template-tile__mini" style={{ transform: `scale(${scale})` }}>
        <ResumeTemplate mapping={mapping} templateId={templateId} />
      </div>
    </div>
  );
});

/** Dock panel: page length, live-thumbnail templates, colour and typography for the live page. */
export function ResumeDesignPanel({
  mapping,
  pageTarget,
  pages,
  onPageTargetChange,
  onShrinkToFit,
  shrinking = false,
  onTemplateChange,
  onPresentationChange,
  onResetDesign,
  onRestoreOriginal,
  onOpenSource,
  staff = false,
}: {
  mapping: ResumeMapping;
  pageTarget: number;
  /** The measured page count of the live page. */
  pages: number;
  onPageTargetChange: (pages: number) => void;
  onShrinkToFit?: (() => void) | undefined;
  shrinking?: boolean | undefined;
  onTemplateChange: (templateId: string) => void;
  onPresentationChange: (patch: Partial<ResumePresentation>) => void;
  onResetDesign?: (() => void) | undefined;
  /** Puts the measured look of the uploaded file back. */
  onRestoreOriginal?: (() => void) | undefined;
  /** Opens the File panel: how the upload was read. */
  onOpenSource?: (() => void) | undefined;
  /** Staff also see the templates not yet released. */
  staff?: boolean | undefined;
}) {
  const fontId = useId();
  const skillsId = useId();
  const headingId = useId();
  const spacingId = useId();
  const sectionSpacingId = useId();
  const scaleId = useId();
  const [category, setCategory] = useState<ResumeTemplateCategory>('all');
  const thumbMapping = useDeferredValue(mapping);
  const presentation = mapping.presentation ?? {};
  const activeTemplate = resolveTemplate(mapping.templateId);
  const fontScale = clampResumeFontScale(presentation.fontScale);

  const templates = availableResumeTemplates(mapping, { staff });
  const visibleTemplates =
    category === 'all' ? templates : templates.filter((t) => t.category === category);
  const measured = hasSourceStyle(presentation) ? presentation.sourceStyle! : null;
  const activeLabel = templates.find((t) => t.id === activeTemplate)?.label ?? 'Template';
  const activePreset = RESUME_COLOR_PRESETS.find(
    (preset) =>
      presentation.accentColor === preset.accentColor &&
      presentation.textColor === preset.textColor,
  );
  const fontLabel =
    RESUME_FONT_OPTIONS.find(
      (opt) => opt.value === (presentation.fontFamily ?? DEFAULT_RESUME_PRESENTATION.fontFamily),
    )?.label ?? 'Font';

  return (
    <div className="resume-studio-panel">
      {measured ? (
        <StudioCard
          title="Your original look"
          collapsible
          defaultOpen={false}
          summary={activeTemplate === 'original' ? 'In use' : 'Available'}
          aside={
            activeTemplate === 'original' ? (
              <span className="resume-studio-card__count">In use</span>
            ) : null
          }
        >
          <p className="resume-panel__hint">
            Read from your file: {describeSourceStyle(measured).join(' · ')}.
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {onRestoreOriginal ? (
              <button type="button" className="jobs-btn-soft" onClick={onRestoreOriginal}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                {activeTemplate === 'original' ? 'Undo my design changes' : 'Use original look'}
              </button>
            ) : null}
            {onOpenSource ? (
              <button
                type="button"
                className="rstudio-link inline-flex items-center gap-1"
                onClick={onOpenSource}
              >
                <FileScan className="h-3.5 w-3.5" aria-hidden />
                How we read your file
              </button>
            ) : null}
          </div>
        </StudioCard>
      ) : null}
      <StudioCard
        title="Page length"
        aside={
          <span
            className="resume-studio-card__count"
            data-over={pages > pageTarget + 0.02 || undefined}
          >
            {pages.toFixed(1)} pg
          </span>
        }
      >
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Page target"
          title="Recruiters expect one page under ~10 years of experience, two above. Shrink to fit tightens spacing, line height, margins, then type — never your words."
        >
          {[1, 2, 3].map((count) => (
            <button
              key={count}
              type="button"
              aria-pressed={pageTarget === count}
              onClick={() => onPageTargetChange(count)}
              className="resume-focus-chip"
            >
              {count} {count === 1 ? 'page' : 'pages'}
            </button>
          ))}
          {onShrinkToFit ? (
            <button
              type="button"
              onClick={onShrinkToFit}
              disabled={shrinking || pages <= pageTarget + 0.02}
              className="jobs-btn-soft ml-auto"
            >
              {shrinking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Wand2 className="h-3.5 w-3.5" aria-hidden />
              )}
              Shrink to fit
            </button>
          ) : null}
        </div>
      </StudioCard>

      <StudioCard
        title="Template"
        collapsible
        summary={activeLabel}
        aside={<span className="resume-studio-card__count">{visibleTemplates.length}</span>}
      >
        <div className="flex flex-wrap gap-1" role="group" aria-label="Template categories">
          {TEMPLATE_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={category === cat.id}
              onClick={() => setCategory(cat.id)}
              className="resume-focus-chip"
            >
              {cat.label}
            </button>
          ))}
        </div>
        {/* Three small live thumbnails a row; what each layout does is its tooltip. */}
        <div className="grid grid-cols-3 gap-1.5">
          {visibleTemplates.map((tpl) => {
            const active = activeTemplate === tpl.id;
            const note = LAYOUT_NOTES[tpl.id];
            return (
              <button
                key={tpl.id}
                type="button"
                aria-pressed={active}
                onClick={() => onTemplateChange(tpl.id)}
                className="resume-template-tile"
                data-compact=""
                aria-label={`${tpl.label} template${tpl.public ? '' : ' (staff preview)'}`}
                title={[tpl.blurb, note, tpl.public ? '' : 'Staff preview']
                  .filter(Boolean)
                  .join(' · ')}
              >
                <TemplateThumb mapping={thumbMapping} templateId={tpl.id} />
                <span className="flex w-full min-w-0 items-center gap-1 font-medium text-ink">
                  <span className="truncate">{tpl.label}</span>
                  {active ? <Check className="h-3 w-3 shrink-0 text-ink2" aria-hidden /> : null}
                  {!tpl.public ? (
                    <span className="resume-template-tile__staff-dot" aria-hidden />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </StudioCard>

      <StudioCard
        title="Colour & alignment"
        collapsible
        defaultOpen={false}
        summary={activePreset?.label ?? 'Custom'}
        aside={
          onResetDesign ? (
            <button
              type="button"
              onClick={onResetDesign}
              className="jobs-btn-soft rstudio-mini"
              title="Reset visual design overrides back to template defaults"
            >
              <RotateCcw className="h-3 w-3" aria-hidden />
              Reset
            </button>
          ) : null
        }
      >
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {RESUME_COLOR_PRESETS.map((preset) => {
            const active =
              presentation.accentColor === preset.accentColor &&
              presentation.textColor === preset.textColor;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onPresentationChange({
                    accentColor: preset.accentColor,
                    textColor: preset.textColor,
                  })
                }
                className="resume-swatch"
              >
                <span
                  className="resume-swatch__dot"
                  style={{ backgroundColor: preset.accentColor }}
                />
                <span className="truncate">{preset.label}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[length:var(--fs-xs)] text-ink2">
            <span>Custom accent</span>
            <input
              type="color"
              aria-label="Custom accent color"
              value={presentation.accentColor ?? DEFAULT_RESUME_PRESENTATION.accentColor}
              onChange={(e) => onPresentationChange({ accentColor: e.target.value })}
              className="h-6 w-8 cursor-pointer rounded border border-edge bg-panel p-0.5"
            />
          </label>
          <div className="flex items-center gap-1" role="group" aria-label="Header alignment">
            <button
              type="button"
              aria-pressed={(presentation.headerAlignment ?? 'left') === 'left'}
              onClick={() => onPresentationChange({ headerAlignment: 'left' })}
              className="resume-focus-chip"
              title="Left-align header"
            >
              <AlignLeft className="h-3 w-3" aria-hidden />
              Left
            </button>
            <button
              type="button"
              aria-pressed={presentation.headerAlignment === 'center'}
              onClick={() => onPresentationChange({ headerAlignment: 'center' })}
              className="resume-focus-chip"
              title="Center-align header"
            >
              <AlignCenter className="h-3 w-3" aria-hidden />
              Center
            </button>
          </div>
        </div>
      </StudioCard>

      <StudioCard
        title="Typography & spacing"
        collapsible
        defaultOpen={false}
        summary={`${fontLabel} · ${Math.round(fontScale * 100)}%`}
      >
        <div className="mb-2.5">
          <div className="mb-1 flex items-center justify-between text-[length:var(--fs-xs)]">
            <label htmlFor={scaleId} className="font-medium text-ink3">
              Type scale
            </label>
            <span className="font-mono text-ink2">{Math.round(fontScale * 100)}%</span>
          </div>
          <input
            id={scaleId}
            type="range"
            min={0.85}
            max={1.2}
            step={0.01}
            value={fontScale}
            onChange={(e) => onPresentationChange({ fontScale: Number.parseFloat(e.target.value) })}
            className="w-full accent-[var(--accent)]"
          />
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <div>
            <label htmlFor={fontId} className={LABEL_CLS}>
              Font family
            </label>
            <select
              id={fontId}
              value={presentation.fontFamily ?? DEFAULT_RESUME_PRESENTATION.fontFamily}
              onChange={(e) =>
                onPresentationChange({
                  fontFamily: e.target.value as ResumePresentation['fontFamily'],
                })
              }
              className={FIELD_CLS}
            >
              {RESUME_FONT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.description}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={skillsId} className={LABEL_CLS}>
              Skill layout
            </label>
            <select
              id={skillsId}
              value={presentation.skillLayout ?? DEFAULT_RESUME_PRESENTATION.skillLayout}
              onChange={(e) =>
                onPresentationChange({
                  skillLayout: e.target.value as ResumePresentation['skillLayout'],
                })
              }
              className={FIELD_CLS}
            >
              {RESUME_SKILL_LAYOUT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={headingId} className={LABEL_CLS}>
              Heading style
            </label>
            <select
              id={headingId}
              value={presentation.headingStyle ?? DEFAULT_RESUME_PRESENTATION.headingStyle}
              onChange={(e) =>
                onPresentationChange({
                  headingStyle: e.target.value as ResumePresentation['headingStyle'],
                })
              }
              className={FIELD_CLS}
            >
              {RESUME_HEADING_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={sectionSpacingId} className={LABEL_CLS}>
              Section rhythm
            </label>
            <select
              id={sectionSpacingId}
              value={presentation.sectionSpacing ?? DEFAULT_RESUME_PRESENTATION.sectionSpacing}
              onChange={(e) =>
                onPresentationChange({
                  sectionSpacing: e.target.value as ResumePresentation['sectionSpacing'],
                })
              }
              className={FIELD_CLS}
            >
              {RESUME_SECTION_SPACING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <span id={spacingId} className={LABEL_CLS}>
              Line height & margins
            </span>
            <div className="grid grid-cols-2 gap-1.5" role="group" aria-labelledby={spacingId}>
              <select
                aria-label="Line height"
                value={presentation.lineHeight ?? DEFAULT_RESUME_PRESENTATION.lineHeight}
                onChange={(e) =>
                  onPresentationChange({
                    lineHeight: e.target.value as ResumePresentation['lineHeight'],
                  })
                }
                className={FIELD_CLS}
              >
                {RESUME_LINE_HEIGHT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Page margin"
                value={presentation.pageMargin ?? DEFAULT_RESUME_PRESENTATION.pageMargin}
                onChange={(e) =>
                  onPresentationChange({
                    pageMargin: e.target.value as ResumePresentation['pageMargin'],
                  })
                }
                className={FIELD_CLS}
              >
                {RESUME_MARGIN_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </StudioCard>
    </div>
  );
}
