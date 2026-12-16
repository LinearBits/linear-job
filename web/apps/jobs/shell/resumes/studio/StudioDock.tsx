import { useId, type KeyboardEvent, type ReactNode } from 'react';
import {
  Brain,
  Eye,
  FileScan,
  GraduationCap,
  History,
  Palette,
  PencilLine,
  Sparkles,
  Target,
  Wand2,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { ResumeEditorTab } from '../workspace/resumeWorkspaceTypes';

/** The tools on the strip, top to bottom (⌥1…⌥6 follow this order). */
const DOCK_ORDER: readonly ResumeEditorTab[] = [
  'edit',
  'review',
  'tailor',
  'prepare',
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
  edit: { label: 'Edit', hint: 'Every field, section by section', icon: PencilLine },
  review: { label: 'Improve', hint: 'Score, AI polish, fixes and insights', icon: Wand2 },
  meaning: { label: 'Insights', hint: 'Seniority, implicit skills and subtext', icon: Brain },
  tailor: { label: 'Tailor', hint: 'Aim it at a job: match, keywords, variants', icon: Sparkles },
  matches: { label: 'Matches', hint: 'Rank recent openings with your LLM', icon: Target },
  prepare: { label: 'Prepare', hint: 'Practice what the role asks for', icon: GraduationCap },
  design: { label: 'Design', hint: 'Template, page fit, colour and type', icon: Palette },
  source: { label: 'File', hint: 'How we read your upload', icon: FileScan },
  history: { label: 'History', hint: 'Snapshots to restore or compare', icon: History },
};

export function studioPanels({
  readOnly,
  owned,
  showMatches,
}: {
  readOnly: boolean;
  owned: boolean;
  showMatches: boolean;
}): ResumeEditorTab[] {
  const tools: ResumeEditorTab[] = ['review', 'meaning', 'tailor'];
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
 * The studio's right edge: an icon strip of tools and, when one is open, its
 * panel beside the page. Closing the panel gives the page the width back.
 * `tabs` lists every panel on offer; only strip tools get an icon, the rest
 * open as views inside their tool's panel (or from elsewhere, like File).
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
          <header className="rstudio-dock__head">
            {views.length > 1 ? (
              <div className="rstudio-dock__views" role="group" aria-label={`${panel.label} views`}>
                {views.map((view) => (
                  <button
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
              type="button"
              className={overlay ? 'jobs-btn-soft rstudio-dock__preview' : 'rstudio-dock__close'}
              onClick={() => onChange(null)}
              aria-label={overlay ? 'Preview résumé' : 'Close panel'}
              title={overlay ? 'Preview résumé' : 'Close panel'}
            >
              {overlay ? (
                <>
                  <Eye size={15} aria-hidden />
                  Preview
                </>
              ) : (
                <X className="h-3.5 w-3.5" aria-hidden />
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
              aria-controls={selected ? panelId : undefined}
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
