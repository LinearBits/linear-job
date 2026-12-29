import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  BookOpenIcon,
  BrainIcon,
  EyeIcon,
  FileScanIcon,
  GraduationCapIcon,
  HistoryIcon,
  PaletteIcon,
  PencilLineIcon,
  SparklesIcon,
  TargetIcon,
  Wand2Icon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ResumeEditorTab } from '../workspace/resumeWorkspaceTypes';

/** The 7 tools on the 40px icon-only strip, top to bottom (⌥1…⌥7 follow this order). */
const DOCK_ORDER: readonly ResumeEditorTab[] = [
  'edit',
  'review',
  'tailor',
  'prepare',
  'encyclopedia',
  'design',
  'history',
];

/**
 * Panels without a tool of their own on the strip: they open as a view of the
 * tool they belong to (Insights beside Improve, Matches beside Tailor) or, for
 * File, from the draft status and the ⋯ menu.
 */
const DOCK_PARENT: Partial<Record<ResumeEditorTab, ResumeEditorTab>> = {
  meaning: 'review',
  matches: 'tailor',
};

/** The views a tool switches between in its panel header. */
const DOCK_VIEWS: Partial<Record<ResumeEditorTab, readonly ResumeEditorTab[]>> = {
  review: ['review', 'meaning'],
  tailor: ['tailor', 'matches'],
};

const DOCK_PANELS: Record<
  ResumeEditorTab,
  {
    label: string;
    /** The tool's one-line purpose, as a tooltip (the panel itself shows no explainer). */
    hint: string;
    icon: LucideIcon;
  }
> = {
  edit: { label: 'Edit', hint: 'Every field, section by section', icon: PencilLineIcon },
  review: { label: 'Improve', hint: 'Score, AI polish, fixes and insights', icon: Wand2Icon },
  meaning: { label: 'Insights', hint: 'Seniority, implicit skills and subtext', icon: BrainIcon },
  tailor: {
    label: 'Tailor',
    hint: 'Aim it at a job: match, keywords, token-saving AI & variants',
    icon: SparklesIcon,
  },
  encyclopedia: {
    label: 'Encyclopedia',
    hint: '160 tech skills, proof audit, comparisons & reference stacks',
    icon: BookOpenIcon,
  },
  matches: {
    label: 'Matches',
    hint: 'Compare skills against a saved job or pasted description',
    icon: TargetIcon,
  },
  prepare: { label: 'Prepare', hint: 'Practice what the role asks for', icon: GraduationCapIcon },
  design: { label: 'Design', hint: 'Template, page fit, color and type', icon: PaletteIcon },
  source: { label: 'File', hint: 'How we read your upload', icon: FileScanIcon },
  history: { label: 'History', hint: 'Snapshots to restore or compare', icon: HistoryIcon },
};

const DOCK_WIDTH_KEY = 'jobs.resume.dockWidth.v1';
const DOCK_WIDTH_MIN = 280;
const DOCK_WIDTH_MAX = 440;
const DOCK_WIDTH_DEFAULT = 324;

function clampDockWidth(px: number): number {
  return Math.min(DOCK_WIDTH_MAX, Math.max(DOCK_WIDTH_MIN, Math.round(px)));
}

function readDockWidth(): number {
  try {
    const raw = Number(window.localStorage.getItem(DOCK_WIDTH_KEY));
    return Number.isFinite(raw) && raw >= DOCK_WIDTH_MIN ? clampDockWidth(raw) : DOCK_WIDTH_DEFAULT;
  } catch {
    return DOCK_WIDTH_DEFAULT;
  }
}

export function studioPanels({
  readOnly,
  owned,
  showMatches,
}: {
  readOnly: boolean;
  owned: boolean;
  showMatches: boolean;
}): ResumeEditorTab[] {
  const tools: ResumeEditorTab[] = ['review', 'meaning', 'tailor', 'encyclopedia'];
  if (readOnly) return owned ? [...tools, 'source'] : tools;
  if (showMatches) tools.push('matches');
  return ['edit', ...tools, 'prepare', 'design', 'source', 'history'];
}

/** The strip tool a panel lights up (a view lights its tool). */
function dockToolOf(tab: ResumeEditorTab): ResumeEditorTab {
  return DOCK_PARENT[tab] ?? tab;
}

/** The tools shown on the strip, in order, out of every panel on offer. */
export function dockRailTabs(tabs: readonly ResumeEditorTab[]): ResumeEditorTab[] {
  return DOCK_ORDER.filter((tab) => tabs.includes(tab));
}

/**
 * The studio's right edge: an ultra-compact 40px icon-only rail of 7 tools
 * and, when one is open, a sleek drag-resizable inspector beside the page.
 * Closing the panel (`]`) gives the page the width back.
 */
export function StudioDock({
  tabs,
  active,
  onChange,
  badges,
  overlay = false,
  headerAction,
  children,
}: {
  tabs: readonly ResumeEditorTab[];
  /** Null: only the strip shows. */
  active: ResumeEditorTab | null;
  onChange: (tab: ResumeEditorTab | null) => void;
  badges?: Partial<Record<ResumeEditorTab, string | number | undefined>> | undefined;
  /** Narrow screens: the panel opens as a sheet over the page. */
  overlay?: boolean;
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  const idPrefix = useId();
  const panel = active ? DOCK_PANELS[active] : null;
  const rail = dockRailTabs(tabs);
  const activeTool = active ? dockToolOf(active) : null;
  const views = activeTool
    ? (DOCK_VIEWS[activeTool] ?? []).filter((view) => tabs.includes(view))
    : [];

  const [panelWidth, setPanelWidth] = useState<number>(readDockWidth);
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const persistWidth = useCallback((next: number) => {
    const clamped = clampDockWidth(next);
    setPanelWidth(clamped);
    try {
      window.localStorage.setItem(DOCK_WIDTH_KEY, String(clamped));
    } catch {
      // Kept for this visit only.
    }
  }, []);

  const onResizePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (overlay) return;
    event.preventDefault();
    dragRef.current = { startX: event.clientX, startWidth: panelWidth };
    setResizing(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onResizePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const delta = dragRef.current.startX - event.clientX;
    setPanelWidth(clampDockWidth(dragRef.current.startWidth + delta));
  };

  const onResizePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const delta = dragRef.current.startX - event.clientX;
    persistWidth(dragRef.current.startWidth + delta);
    dragRef.current = null;
    setResizing(false);
  };

  useEffect(() => {
    if (!resizing) return;
    const stop = () => {
      dragRef.current = null;
      setResizing(false);
    };
    window.addEventListener('pointercancel', stop);
    return () => window.removeEventListener('pointercancel', stop);
  }, [resizing]);

  // Roving tabs: arrows / Home / End move between tools and open the one reached.
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = rail.length - 1;
    const next =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    const tab = rail[next]!;
    onChange(tab);
    document.getElementById(`${idPrefix}-tab-${tab}`)?.focus();
  };
  const panelId = activeTool ? `${idPrefix}-panel-${activeTool}` : undefined;
  return (
    <aside
      className="rstudio-dock"
      data-open={active ? '' : undefined}
      data-overlay={overlay ? '' : undefined}
      data-resizing={resizing ? '' : undefined}
      style={
        !overlay
          ? ({ ['--rstudio-dock-w' as string]: `${panelWidth}px` } as CSSProperties)
          : undefined
      }
      aria-label="Studio tools"
    >
      {active && panel ? (
        <section
          className="rstudio-dock__panel"
          role={rail.includes(activeTool!) ? 'tabpanel' : 'region'}
          id={panelId}
          {...(rail.includes(activeTool!)
            ? { 'aria-labelledby': `${idPrefix}-tab-${activeTool}` }
            : { 'aria-label': panel.label })}
        >
          {!overlay ? (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize studio panel"
              aria-valuemin={DOCK_WIDTH_MIN}
              aria-valuemax={DOCK_WIDTH_MAX}
              aria-valuenow={panelWidth}
              tabIndex={0}
              title="Drag to resize · Double-click to reset"
              className="rstudio-dock__resizer"
              onPointerDown={onResizePointerDown}
              onPointerMove={onResizePointerMove}
              onPointerUp={onResizePointerUp}
              onDoubleClick={() => persistWidth(DOCK_WIDTH_DEFAULT)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  persistWidth(panelWidth + 20);
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  persistWidth(panelWidth - 20);
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  persistWidth(DOCK_WIDTH_DEFAULT);
                }
              }}
            />
          ) : null}
          <header className="rstudio-dock__head">
            {views.length > 1 ? (
              <div className="rstudio-dock__views" role="group" aria-label={`${panel.label} views`}>
                {views.map((view) => (
                  <button
                    tabIndex={0}
                    key={view}
                    type="button"
                    aria-pressed={active === view}
                    title={DOCK_PANELS[view].hint}
                    onClick={() => onChange(view)}
                  >
                    {DOCK_PANELS[view].label}
                  </button>
                ))}
              </div>
            ) : (
              <h2 className="rstudio-dock__title" title={panel.hint}>
                {panel.label}
              </h2>
            )}
            {headerAction}
            <button
              tabIndex={0}
              type="button"
              className={overlay ? 'jobs-btn-soft rstudio-dock__preview' : 'rstudio-dock__close'}
              onClick={() => onChange(null)}
              aria-label={overlay ? 'Preview résumé' : 'Close panel'}
              title={overlay ? 'Preview résumé' : 'Close panel (])'}
            >
              {overlay ? (
                <>
                  <EyeIcon size={14} aria-hidden />
                  Preview
                </>
              ) : (
                <XIcon className="h-3.5 w-3.5" aria-hidden />
              )}
            </button>
          </header>
          {/* Keyed by panel: each opens at its own top, not where the last one scrolled. */}
          <div className="rstudio-dock__scroll" key={active}>
            {children}
          </div>
        </section>
      ) : null}
      <div
        className="rstudio-dock__tabs"
        role="tablist"
        aria-label="Studio tools"
        aria-orientation={overlay ? 'horizontal' : 'vertical'}
      >
        {rail.map((tab, index) => {
          const meta = DOCK_PANELS[tab];
          const selected = activeTool === tab;
          const badge = badges?.[tab];
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`${idPrefix}-tab-${tab}`}
              aria-selected={selected}
              className="rstudio-dock__tab"
              tabIndex={
                selected || (index === 0 && (!activeTool || !rail.includes(activeTool))) ? 0 : -1
              }
              onKeyDown={(event) => onTabKeyDown(event, index)}
              onClick={() => onChange(selected ? null : tab)}
              title={`${meta.label} — ${meta.hint} (⌥${index + 1})`}
            >
              <meta.icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              <span className="rstudio-dock__tab-label">{meta.label}</span>
              {badge !== undefined && badge !== 0 && badge !== '' ? (
                <span
                  className="rstudio-dock__badge"
                  data-tone={tab === 'review' ? 'warn' : undefined}
                >
                  {badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
