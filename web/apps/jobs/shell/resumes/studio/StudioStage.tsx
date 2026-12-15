import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ArrowRight,
  Brain,
  Check,
  ChevronDown,
  ClipboardCopy,
  Columns2,
  Eye,
  FileText,
  Focus,
  Glasses,
  Highlighter,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Repeat2,
  Ruler,
  ScanSearch,
  Sparkles,
  Timer,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import type { ResumeMapping, ResumeSectionId } from '../data/resumesApi';
import { EditableResumeCanvas } from '../customize/EditableResumeCanvas';
import { sectionLabel } from '../customize/editorModel';
import type { ResumeInspectorTab } from '../customize/ResumeCanvasInspector';
import { InteractiveResumePreview } from '../intel/InteractiveResumePreview';
import { resumePlainText } from '../export/resumePlainText';
import { diffResumes } from '../history/resumeHistory';
import { analyzeFullResumeMeaning } from '../meaning/semanticMeaning';
import { ResumePopover } from '../workspace/ResumePopover';
import type { TailorDraft } from './useStudioTailor';
import { repeatedWords } from './resumeFixers';
import { pageHighlightsSupported, usePageCount, usePageHighlights } from './usePageHighlights';

export type StageLens = 'meaning' | 'xray' | 'keywords' | 'scan' | 'repeats' | 'spotlight' | 'ats';

/** Zoom asked of the page: fit the column, or a fixed scale. */
export type StageZoom = number | 'fit';

const LENSES: readonly { id: StageLens; label: string; hint: string; icon: LucideIcon }[] = [
  {
    id: 'meaning',
    label: 'Meaning',
    hint: 'See the meaning beneath the words: authority proof, inferred seniority, implicit skills & subtext',
    icon: Brain,
  },
  {
    id: 'keywords',
    label: 'Keywords',
    hint: 'Highlight the target job’s keywords on the page',
    icon: Highlighter,
  },
  {
    id: 'scan',
    label: '6-second scan',
    hint: 'What a recruiter sees in six seconds: names, titles, dates, numbers',
    icon: Timer,
  },
  {
    id: 'xray',
    label: 'X-Ray',
    hint: 'Metrics, weak verbs, buzzwords and skills, marked on the page',
    icon: ScanSearch,
  },
  {
    id: 'repeats',
    label: 'Repeats',
    hint: 'Words you lean on three or more times — vary them',
    icon: Repeat2,
  },
  {
    id: 'spotlight',
    label: 'Spotlight',
    hint: 'Dim everything but the section you are working on',
    icon: Focus,
  },
  {
    id: 'ats',
    label: 'ATS text',
    hint: 'The plain text an applicant tracking system reads',
    icon: FileText,
  },
];

/** Read-only preview: fit the 8.5in page to the column (never above 100%). */
function usePreviewZoom(ref: RefObject<HTMLDivElement | null>, active: boolean): number {
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const measure = () => setZoom(Math.min(1, Math.max(0.4, (node.clientWidth - 32) / 816)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, ref]);
  return zoom;
}

/**
 * The studio's centre: the résumé page itself, edited in place, and — while
 * a tailored draft is previewed — a ribbon to apply, keep or discard it. The
 * lenses, page breaks and zoom are the studio's (StageLensControls and
 * StageZoomControls sit in its status bar), so nothing floats over the page.
 */
export function StudioStage({
  mapping,
  title,
  readOnly,
  resetKey,
  draft,
  draftBusy,
  canSaveDraft,
  keywords,
  onChange,
  onDraftChange,
  onApplyDraft,
  onSaveDraft,
  onDiscardDraft,
  onAddSkill,
  onOpenPanel,
  onOpenMeaning,
  onOpenFind,
  onSelectSection,
  onPagesChange,
  shrinking,
  spotlight = null,
  spellcheck = true,
  explain = true,
  lens = null,
  onLensChange,
  pageBreaks = true,
  guides = false,
  zoom = 'fit',
  onZoomChange,
  onZoomMeasured,
}: {
  mapping: ResumeMapping;
  title: string;
  readOnly: boolean;
  resetKey: string;
  draft: TailorDraft | null;
  draftBusy: boolean;
  canSaveDraft: boolean;
  /** The target job's keywords, for the Keywords lens (empty: lens disabled). */
  keywords: readonly string[];
  onChange: (mapping: ResumeMapping) => void;
  onDraftChange: (mapping: ResumeMapping) => void;
  onApplyDraft: () => void;
  onSaveDraft: () => void;
  onDiscardDraft: () => void;
  onAddSkill?: ((name: string) => void) | undefined;
  onOpenPanel: (panel: ResumeInspectorTab) => void;
  onOpenMeaning?: (() => void) | undefined;
  onOpenFind: () => void;
  onSelectSection: (section: ResumeSectionId | 'header' | null) => void;
  onPagesChange: (pages: number) => void;
  /** Shrink to fit is stepping the page: the ATS view (no page to measure) steps aside. */
  shrinking?: boolean | undefined;
  /** The section the Spotlight lens keeps lit (the one picked in the outline or on the page). */
  spotlight?: ResumeSectionId | null | undefined;
  /** The browser's spelling marks on the page's editable text. */
  spellcheck?: boolean | undefined;
  /** Hovering a skill or job title opens its encyclopedia card. */
  explain?: boolean | undefined;
  /** The lens painted on the page (null: the plain page). */
  lens?: StageLens | null | undefined;
  onLensChange: (lens: StageLens | null) => void;
  /** A line where each US Letter page ends. */
  pageBreaks?: boolean | undefined;
  /** Margin and alignment guides on the paper. */
  guides?: boolean | undefined;
  /** The page's zoom: fit the column or a fixed scale (editable page only). */
  zoom?: StageZoom | undefined;
  /** The page asked for a zoom itself (⌘= / ⌘- / ⌘0 on the page). */
  onZoomChange?: ((zoom: StageZoom) => void) | undefined;
  /** The scale the page is drawn at, once measured. */
  onZoomMeasured?: ((scale: number) => void) | undefined;
}) {
  const { push: toast } = useToast();
  const showGuides = guides;
  const setLens = onLensChange;
  const [showDraftDiff, setShowDraftDiff] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const previewZoom = usePreviewZoom(previewRef, readOnly && lens !== 'ats');
  const shown = draft?.mapping ?? mapping;
  const revision = shown;

  useEffect(() => {
    if (!draft) setShowDraftDiff(false);
  }, [draft]);

  const draftChanges = useMemo(
    () => (draft ? diffResumes({ title, mapping }, { title, mapping: draft.mapping }) : []),
    [draft, mapping, title],
  );
  const draftBulletPairs = useMemo(() => {
    if (!draft || !showDraftDiff) return [];
    const pairs: Array<{
      key: string;
      role: string;
      before: string;
      after: string;
      status: 'rewritten' | 'reordered';
    }> = [];
    (draft.mapping.experience ?? []).forEach((role, ri) => {
      const baseRole = mapping.experience?.[ri];
      if (!baseRole) return;
      const roleName = [role.role, role.company].filter(Boolean).join(' · ') || `Role ${ri + 1}`;
      const baseBulletSet = new Set(
        (baseRole.bullets ?? []).map((b) => (b.text ?? '').trim()).filter(Boolean),
      );
      (role.bullets ?? []).forEach((bullet, bi) => {
        const afterText = (bullet.text ?? '').trim();
        const beforeText = (baseRole.bullets?.[bi]?.text ?? '').trim();
        if (!afterText || afterText === beforeText) return;
        pairs.push({
          key: `exp-${ri}-${bi}`,
          role: roleName,
          before: beforeText || '(New bullet)',
          after: afterText,
          status: baseBulletSet.has(afterText) ? 'reordered' : 'rewritten',
        });
      });
    });
    return pairs;
  }, [draft, mapping.experience, showDraftDiff]);

  const meaningReport = useMemo(
    () => (lens === 'meaning' ? analyzeFullResumeMeaning(shown) : null),
    [lens, shown],
  );

  const repeats = useMemo(() => (lens === 'repeats' ? repeatedWords(shown) : []), [lens, shown]);
  const repeatTerms = useMemo(() => repeats.map((repeat) => repeat.word), [repeats]);
  usePageHighlights(rootRef, {
    keywords: lens === 'keywords' ? keywords : null,
    scan: lens === 'scan',
    repeats: lens === 'repeats' ? repeatTerms : null,
    revision,
  });

  // Spotlight & Meaning: mark the lit section or bullet meaning tiers directly on the DOM.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const frame = window.requestAnimationFrame(() => {
      for (const node of root.querySelectorAll<HTMLElement>('[data-resume-section-id]')) {
        const lit = lens === 'spotlight' && node.dataset.resumeSectionId === spotlight;
        if (lit) node.setAttribute('data-spotlit', '');
        else node.removeAttribute('data-spotlit');
      }
      const bullets = root.querySelectorAll<HTMLElement>(
        '.resume-template li, .resume-template [data-resume-bullet]',
      );
      if (lens === 'meaning' && meaningReport) {
        const byText = new Map(
          meaningReport.bulletMeanings.map((b) => [b.text.toLowerCase(), b.signalTier]),
        );
        for (const el of bullets) {
          const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
          const tier = byText.get(text);
          if (tier) el.setAttribute('data-meaning-tier', tier);
          else el.removeAttribute('data-meaning-tier');
        }
      } else {
        for (const el of bullets) el.removeAttribute('data-meaning-tier');
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [lens, meaningReport, revision, spotlight]);
  const pages = usePageCount(rootRef, `${resetKey}:${lens === 'ats' ? 'ats' : 'page'}`);
  const pagesRef = useRef(onPagesChange);
  pagesRef.current = onPagesChange;
  useEffect(() => {
    if (lens !== 'ats') pagesRef.current(pages);
  }, [lens, pages]);

  useEffect(() => {
    if (lens === 'keywords' && keywords.length === 0) setLens(null);
  }, [keywords.length, lens, setLens]);
  // Shrinking measures the page after every step; the ATS text view has none.
  useEffect(() => {
    if (shrinking && lens === 'ats') setLens(null);
  }, [lens, setLens, shrinking]);

  const draftSummary = useMemo(() => {
    if (!draft) return '';
    const count = diffResumes({ title, mapping }, { title, mapping: draft.mapping }).length;
    if (count > 0) return `${count} ${count === 1 ? 'change' : 'changes'} from your résumé`;
    return JSON.stringify(draft.mapping) === JSON.stringify(mapping)
      ? 'Same as your résumé'
      : 'Same words, reordered to lead with what the posting asks for';
  }, [draft, mapping, title]);
  const atsText = useMemo(() => (lens === 'ats' ? resumePlainText(shown) : ''), [lens, shown]);

  const copyAts = () => {
    const failed = () => toast('Clipboard copy unavailable.', 'info');
    if (!navigator.clipboard?.writeText) return failed();
    void navigator.clipboard
      .writeText(atsText)
      .then(() => toast('ATS text copied.', 'good'), failed);
  };

  return (
    <section
      ref={rootRef}
      className="rstudio-stage"
      aria-label="Résumé page"
      data-lens={lens ?? undefined}
      data-explain={explain && lens !== 'xray' ? '' : undefined}
      data-spotlight={lens === 'spotlight' && spotlight ? spotlight : undefined}
      data-breaks={pageBreaks && lens !== 'ats' ? '' : undefined}
      data-guides={showGuides && lens !== 'ats' ? '' : undefined}
      data-draft={draft ? draft.origin : undefined}
    >
      {draft ? (
        <div className="rstudio-ribbon" role="region" aria-label="Tailored draft">
          <span className="rstudio-ribbon__badge">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {draft.origin === 'variant' ? 'Variant' : draft.origin === 'ai' ? 'AI draft' : 'Draft'}
          </span>
          <p className="rstudio-ribbon__text">
            <strong>{draft.label}</strong>
            <span>
              {draftSummary}
              {draft.tokenSavings && draft.tokenSavings.savedPercent > 0
                ? ` · vector store saved ${draft.tokenSavings.savedPercent}% of tokens`
                : ''}
              {draft.cached ? ' · from cache, no AI cost' : ''}
            </span>
          </p>
          <div className="rstudio-ribbon__actions">
            <button
              type="button"
              className="jobs-btn-soft"
              aria-pressed={showDraftDiff}
              onClick={() => setShowDraftDiff((v) => !v)}
              title="Compare tailored draft against your base résumé"
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden />
              {showDraftDiff ? 'Hide diff' : 'Compare changes'}
            </button>
            {!readOnly ? (
              <button
                type="button"
                className="jobs-btn-hue"
                onClick={onApplyDraft}
                disabled={draftBusy}
              >
                <Check className="h-3.5 w-3.5" aria-hidden />
                Apply to résumé
              </button>
            ) : null}
            {canSaveDraft && (draft.origin !== 'variant' || draft.edited) ? (
              <button
                type="button"
                className="jobs-btn-soft"
                onClick={onSaveDraft}
                disabled={draftBusy}
              >
                {draftBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
                {draft.origin === 'variant' ? 'Save as new variant' : 'Save as variant'}
              </button>
            ) : null}
            <button
              type="button"
              className="jobs-btn-soft"
              data-icon-only
              onClick={onDiscardDraft}
              aria-label={draft.origin === 'variant' ? 'Close variant' : 'Discard draft'}
              title={draft.origin === 'variant' ? 'Back to your résumé' : 'Discard draft'}
            >
              {draft.origin === 'variant' ? (
                <Undo2 className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <X className="h-3.5 w-3.5" aria-hidden />
              )}
            </button>
          </div>
        </div>
      ) : null}

      {draft && showDraftDiff ? (
        <div
          className="mx-auto my-2 w-full max-w-4xl rounded-xl border border-edge bg-panel p-3.5 shadow-sm"
          role="region"
          aria-label="Draft vs. base résumé comparison"
          data-testid="studio-stage-diff"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge pb-2">
            <div>
              <h3 className="text-[length:var(--fs-sm)] font-semibold text-ink">
                Comparing “{draft.label}” vs. your base résumé
              </h3>
              <p className="text-[length:var(--fs-xs)] text-ink3">
                Review every section and bullet adjustment before applying to your base résumé.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowDraftDiff(false)}
              className="jobs-btn-soft rstudio-mini"
            >
              Close diff
            </button>
          </div>

          {draftChanges.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {draftChanges.map((change) => (
                <span key={change.section} className="resume-chip">
                  <strong className="text-ink">{change.label}:</strong> {change.detail}
                </span>
              ))}
            </div>
          ) : null}

          {(mapping.summary ?? '').trim() !== (draft.mapping.summary ?? '').trim() ? (
            <div className="mt-3 grid gap-2 rounded-lg border border-edge bg-surface/60 p-2.5 text-[length:var(--fs-xs)] sm:grid-cols-2">
              <div>
                <span className="block text-[length:var(--fs-2xs)] font-semibold text-ink3">
                  Base summary
                </span>
                <p className="mt-1 text-ink2">{mapping.summary || '(None)'}</p>
              </div>
              <div>
                <span className="block text-[length:var(--fs-2xs)] font-semibold text-good">
                  Tailored summary
                </span>
                <p className="mt-1 text-ink">{draft.mapping.summary || '(None)'}</p>
              </div>
            </div>
          ) : null}

          {draftBulletPairs.length > 0 ? (
            <ul className="mt-3 grid max-h-64 gap-2 overflow-y-auto pr-1 text-[length:var(--fs-xs)]">
              {draftBulletPairs.map((pair) => (
                <li key={pair.key} className="rounded-lg border border-edge bg-surface/60 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink2">{pair.role}</span>
                    <span
                      className={cn(
                        'resume-chip',
                        pair.status === 'rewritten' ? 'text-good' : 'text-ink2',
                      )}
                    >
                      {pair.status === 'rewritten' ? 'Rewritten' : 'Reordered to top'}
                    </span>
                  </div>
                  <div className="mt-1.5 grid gap-1.5 sm:grid-cols-[1fr_auto_1fr] sm:items-start">
                    <p className="rounded bg-panel2/70 p-1.5 text-ink3 line-through">
                      {pair.before}
                    </p>
                    <ArrowRight
                      className="mt-1.5 hidden h-3.5 w-3.5 text-ink3 sm:block"
                      aria-hidden
                    />
                    <p className="rounded bg-good/10 p-1.5 text-ink">{pair.after}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : draftChanges.length === 0 ? (
            <p className="mt-2.5 text-[length:var(--fs-xs)] text-ink2">
              {draftSummary}. Skills or bullets were prioritized without changing wording.
            </p>
          ) : null}
        </div>
      ) : null}

      {lens === 'meaning' && meaningReport ? (
        <div className="rstudio-lens-note" role="status">
          <span className="rstudio-lens-note__lead">Meaning lens:</span>
          <span className="rstudio-lens-note__chip">{meaningReport.seniority.level}</span>
          <span className="rstudio-lens-note__chip">
            Coherence {meaningReport.coherence.score}/100
          </span>
          <span className="rstudio-lens-note__chip">
            {meaningReport.implicitSkills.length} implicit skills
          </span>
          <span className="rstudio-lens-note__chip">
            {meaningReport.bulletMeanings.filter((b) => b.signalTier === 'risk').length} subtext
            risks
          </span>
          {onOpenMeaning ? (
            <button
              type="button"
              onClick={onOpenMeaning}
              className="jobs-btn-soft rstudio-mini ml-1"
            >
              Open Meaning workbench →
            </button>
          ) : null}
        </div>
      ) : null}

      {lens === 'repeats' || lens === 'spotlight' ? (
        <div className="rstudio-lens-note" role="status">
          {lens === 'spotlight' ? (
            spotlight ? (
              <span>
                Spotlight on <strong>{sectionLabel(spotlight)}</strong> — pick another section in
                the outline or on the page.
              </span>
            ) : (
              <span>Pick a section in the outline or click one on the page to spotlight it.</span>
            )
          ) : repeats.length === 0 ? (
            <span>No word shows up three or more times — nicely varied.</span>
          ) : (
            <>
              <span className="rstudio-lens-note__lead">Used 3+ times:</span>
              {repeats.map((repeat) => (
                <span key={repeat.word} className="rstudio-lens-note__chip">
                  {repeat.word}
                  <span aria-label={`${repeat.count} times`}>×{repeat.count}</span>
                </span>
              ))}
            </>
          )}
        </div>
      ) : null}

      <div className="rstudio-stage__canvas" spellCheck={spellcheck}>
        {lens === 'ats' ? (
          <div className="rstudio-ats">
            <div className="rstudio-ats__head">
              <p>
                <strong>What an ATS reads.</strong> Plain text, top to bottom — no columns, icons or
                colour. If something is missing here, a parser misses it too.
              </p>
              <button type="button" className="jobs-btn-soft" onClick={copyAts}>
                <ClipboardCopy className="h-3.5 w-3.5" aria-hidden />
                Copy
              </button>
            </div>
            <pre className="rstudio-ats__text" tabIndex={0} aria-label="ATS plain text">
              {atsText}
            </pre>
          </div>
        ) : readOnly ? (
          <div
            ref={previewRef}
            className="rstudio-stage__preview"
            style={{ ['--rstudio-preview-zoom' as string]: previewZoom }}
          >
            <InteractiveResumePreview
              mapping={shown}
              redactContact
              xrayMode={lens === 'xray'}
              templateClassName="resume-editor-live-template"
            />
          </div>
        ) : (
          <EditableResumeCanvas
            variant="studio"
            mapping={shown}
            resetKey={draft ? `${resetKey}:draft:${draft.session}` : resetKey}
            xray={lens === 'xray'}
            enableEntityPopovers={lens === 'xray' || explain}
            onAddSkill={onAddSkill}
            onChange={draft ? onDraftChange : onChange}
            onOpenPanel={onOpenPanel}
            onOpenFind={onOpenFind}
            onSelectSection={onSelectSection}
            zoomPref={zoom}
            onZoomPrefChange={onZoomChange}
            onZoomChange={onZoomMeasured}
          />
        )}
      </div>
    </section>
  );
}

const LENS_BY_ID = Object.fromEntries(LENSES.map((entry) => [entry.id, entry])) as Record<
  StageLens,
  (typeof LENSES)[number]
>;

/** Lenses one click away on the status bar; the rest sit in the Lenses menu. */
const EVERYDAY_LENSES: readonly StageLens[] = ['scan', 'ats'];
const MENU_LENSES: readonly StageLens[] = ['meaning', 'keywords', 'xray', 'repeats', 'spotlight'];

function lensDisabledReason(id: StageLens, keywords: readonly string[]): string | null {
  const painted = id === 'keywords' || id === 'scan' || id === 'repeats';
  if (id === 'keywords' && keywords.length === 0) {
    return 'Set a target job with a description to highlight its keywords';
  }
  if (painted && !pageHighlightsSupported()) return 'Your browser can’t paint this lens';
  return null;
}

/**
 * The page's view controls for the status bar: page breaks and the everyday
 * lenses as toggles, every other lens (and the margin guides) in one menu.
 */
export function StageLensControls({
  lens,
  onLensChange,
  pageBreaks,
  onPageBreaksChange,
  guides,
  onGuidesChange,
  keywords,
}: {
  lens: StageLens | null;
  onLensChange: (lens: StageLens | null) => void;
  pageBreaks: boolean;
  onPageBreaksChange: (on: boolean) => void;
  guides: boolean;
  onGuidesChange: (on: boolean) => void;
  keywords: readonly string[];
}) {
  const toggle = (id: StageLens) => onLensChange(lens === id ? null : id);
  const menuLens = lens && MENU_LENSES.includes(lens) ? LENS_BY_ID[lens] : null;
  return (
    <div className="rstudio-lenses" role="group" aria-label="Page lenses">
      <button
        type="button"
        className="rstudio-lenses__btn"
        aria-pressed={pageBreaks}
        onClick={() => onPageBreaksChange(!pageBreaks)}
        title="Show where each US Letter page ends"
      >
        <Eye className="h-3 w-3" aria-hidden />
        <span className="rstudio-lenses__label">Page breaks</span>
      </button>
      {EVERYDAY_LENSES.map((id) => {
        const { label, hint, icon: Icon } = LENS_BY_ID[id];
        const reason = lensDisabledReason(id, keywords);
        return (
          <button
            key={id}
            type="button"
            className="rstudio-lenses__btn"
            aria-pressed={lens === id}
            disabled={Boolean(reason)}
            onClick={() => toggle(id)}
            title={reason ?? hint}
          >
            <Icon className="h-3 w-3" aria-hidden />
            <span className="rstudio-lenses__label">{label}</span>
          </button>
        );
      })}
      <ResumePopover
        label="Lenses"
        width={264}
        align="right"
        trigger={(props) => (
          <button
            {...props}
            className="rstudio-lenses__btn"
            aria-pressed={Boolean(menuLens) || guides}
            aria-label={menuLens ? `Lenses: ${menuLens.label}` : 'More lenses'}
            title="More lenses"
          >
            {menuLens ? (
              <menuLens.icon className="h-3 w-3" aria-hidden />
            ) : (
              <Glasses className="h-3 w-3" aria-hidden />
            )}
            <span className="rstudio-lenses__label rstudio-lenses__label--keep">
              {menuLens ? menuLens.label : 'Lenses'}
            </span>
            <ChevronDown className="h-3 w-3 opacity-70" aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <div className="resume-more">
            {MENU_LENSES.map((id) => {
              const { label, hint, icon: Icon } = LENS_BY_ID[id];
              const reason = lensDisabledReason(id, keywords);
              return (
                <button
                  key={id}
                  type="button"
                  className="resume-more__item"
                  aria-pressed={lens === id}
                  disabled={Boolean(reason)}
                  title={reason ?? hint}
                  onClick={() => {
                    close();
                    toggle(id);
                  }}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {lens === id ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                </button>
              );
            })}
            <hr className="resume-more__sep" />
            <button
              type="button"
              className="resume-more__item"
              aria-pressed={guides}
              title="Margin and alignment guides on the paper"
              onClick={() => {
                close();
                onGuidesChange(!guides);
              }}
            >
              <Ruler className="h-3.5 w-3.5" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Guides</span>
              {guides ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
            </button>
          </div>
        )}
      </ResumePopover>
    </div>
  );
}

const ZOOM_MIN = 0.55;
const ZOOM_MAX = 1.35;
const ZOOM_STEP = 0.1;

/** Zoom for the status bar: out, the scale (click for 100%), in, and fit to width. */
export function StageZoomControls({
  zoom,
  scale,
  onZoomChange,
}: {
  zoom: StageZoom;
  /** The scale the page is drawn at (fit resolves to one). */
  scale: number;
  onZoomChange: (zoom: StageZoom) => void;
}) {
  const step = (delta: number) =>
    onZoomChange(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((scale + delta) * 100) / 100)));
  return (
    <div className="rstudio-zoom" role="group" aria-label="Zoom">
      <button
        type="button"
        onClick={() => step(-ZOOM_STEP)}
        disabled={scale <= ZOOM_MIN}
        aria-label="Zoom out"
        title="Zoom out (⌘−)"
      >
        <Minus className="h-3 w-3" aria-hidden />
      </button>
      <button
        type="button"
        className="rstudio-zoom__value"
        onClick={() => onZoomChange(1)}
        aria-label={`Zoom ${Math.round(scale * 100)}% — reset to 100%`}
        title="Reset to 100% (⌘0)"
      >
        {Math.round(scale * 100)}%
      </button>
      <button
        type="button"
        onClick={() => step(ZOOM_STEP)}
        disabled={scale >= ZOOM_MAX}
        aria-label="Zoom in"
        title="Zoom in (⌘=)"
      >
        <Plus className="h-3 w-3" aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => onZoomChange('fit')}
        aria-pressed={zoom === 'fit'}
        aria-label="Fit page to width"
        title="Fit page to width"
      >
        <Maximize2 className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}
