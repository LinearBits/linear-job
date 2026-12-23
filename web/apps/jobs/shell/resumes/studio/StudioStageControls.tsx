import {
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  FileTextIcon,
  FocusIcon,
  GlassesIcon,
  HighlighterIcon,
  Maximize2Icon,
  MinusIcon,
  PlusIcon,
  Repeat2Icon,
  RulerIcon,
  ScanSearchIcon,
  TimerIcon,
  type LucideIcon,
} from 'lucide-react';
import { ResumePopover } from '../workspace/ResumePopover';
import { pageHighlightsSupported } from './usePageHighlights';

export type StageLens = 'meaning' | 'xray' | 'keywords' | 'scan' | 'repeats' | 'spotlight' | 'ats';

/** Zoom asked of the page: fit the column, or a fixed scale. */
export type StageZoom = number | 'fit';

const LENSES: readonly { id: StageLens; label: string; hint: string; icon: LucideIcon }[] = [
  {
    id: 'meaning',
    label: 'Meaning',
    hint: 'See the meaning beneath the words: authority proof, inferred seniority, implicit skills & subtext',
    icon: BrainIcon,
  },
  {
    id: 'keywords',
    label: 'Keywords',
    hint: 'Highlight the target job’s keywords on the page',
    icon: HighlighterIcon,
  },
  {
    id: 'scan',
    label: '6-second scan',
    hint: 'What a recruiter sees in six seconds: names, titles, dates, numbers',
    icon: TimerIcon,
  },
  {
    id: 'xray',
    label: 'X-Ray',
    hint: 'Metrics, weak verbs, buzzwords and skills, marked on the page',
    icon: ScanSearchIcon,
  },
  {
    id: 'repeats',
    label: 'Repeats',
    hint: 'Words you lean on three or more times — vary them',
    icon: Repeat2Icon,
  },
  {
    id: 'spotlight',
    label: 'Spotlight',
    hint: 'Dim everything but the section you are working on',
    icon: FocusIcon,
  },
  {
    id: 'ats',
    label: 'ATS text',
    hint: 'The plain text an applicant tracking system reads',
    icon: FileTextIcon,
  },
];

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
        tabIndex={0}
        type="button"
        className="rstudio-lenses__btn"
        aria-pressed={pageBreaks}
        onClick={() => onPageBreaksChange(!pageBreaks)}
        title="Show where each US Letter page ends"
      >
        <EyeIcon className="h-3 w-3" aria-hidden />
        <span className="rstudio-lenses__label">Page breaks</span>
      </button>
      {EVERYDAY_LENSES.map((id) => {
        const { label, hint, icon: Icon } = LENS_BY_ID[id];
        const reason = lensDisabledReason(id, keywords);
        return (
          <button
            tabIndex={0}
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
            tabIndex={0}
            {...props}
            className="rstudio-lenses__btn"
            aria-pressed={Boolean(menuLens) || guides}
            aria-label={menuLens ? `Lenses: ${menuLens.label}` : 'More lenses'}
            title="More lenses"
          >
            {menuLens ? (
              <menuLens.icon className="h-3 w-3" aria-hidden />
            ) : (
              <GlassesIcon className="h-3 w-3" aria-hidden />
            )}
            <span className="rstudio-lenses__label rstudio-lenses__label--keep">
              {menuLens ? menuLens.label : 'Lenses'}
            </span>
            <ChevronDownIcon className="h-3 w-3 opacity-70" aria-hidden />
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
                  tabIndex={0}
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
                  {lens === id ? <CheckIcon className="h-3.5 w-3.5" aria-hidden /> : null}
                </button>
              );
            })}
            <hr className="resume-more__sep" />
            <button
              tabIndex={0}
              type="button"
              className="resume-more__item"
              aria-pressed={guides}
              title="Margin and alignment guides on the paper"
              onClick={() => {
                close();
                onGuidesChange(!guides);
              }}
            >
              <RulerIcon className="h-3.5 w-3.5" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Guides</span>
              {guides ? <CheckIcon className="h-3.5 w-3.5" aria-hidden /> : null}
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
        tabIndex={0}
        type="button"
        onClick={() => step(-ZOOM_STEP)}
        disabled={scale <= ZOOM_MIN}
        aria-label="Zoom out"
        title="Zoom out (⌘−)"
      >
        <MinusIcon className="h-3 w-3" aria-hidden />
      </button>
      <button
        tabIndex={0}
        type="button"
        className="rstudio-zoom__value"
        onClick={() => onZoomChange(1)}
        aria-label={`Zoom ${Math.round(scale * 100)}% — reset to 100%`}
        title="Reset to 100% (⌘0)"
      >
        {Math.round(scale * 100)}%
      </button>
      <button
        tabIndex={0}
        type="button"
        onClick={() => step(ZOOM_STEP)}
        disabled={scale >= ZOOM_MAX}
        aria-label="Zoom in"
        title="Zoom in (⌘=)"
      >
        <PlusIcon className="h-3 w-3" aria-hidden />
      </button>
      <button
        tabIndex={0}
        type="button"
        onClick={() => onZoomChange('fit')}
        aria-pressed={zoom === 'fit'}
        aria-label="Fit page to width"
        title="Fit page to width"
      >
        <Maximize2Icon className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}
