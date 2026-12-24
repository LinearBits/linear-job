/**
 * Skill marks + the shared hover panel for job detail, matches and résumé
 * intel. Every mark resolves to a skill entry (its name, icon, summary,
 * review points, interview angles and cheat sheet) without leaving Jobs.
 */

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  FileTextIcon,
  InfoIcon,
  MessageSquareIcon,
  PlusIcon,
  SparklesIcon,
} from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { navigateToAppUrl, pagePath } from '@/lib/navigation/appRoute';
import { cn } from '@/lib/utils/cn';
import { rovingKeyDown } from '@/lib/utils/rovingFocus';
import { useSkillVocabulary } from '@/shell/resume-insight/useSkillVocabulary';
import { TechSkillIcon } from '@/shell/jobsTechSkillsSeam';
import {
  HoverCardPanel,
  useHoverCardController,
  type HoverCardController,
} from '@jobs/components/hover-card';
import {
  findSkillSpans,
  skillEntryFor,
  skillIdFor,
  skillLabel,
} from '@jobs/shell/jobs/data/skillSpans';
import { TechSkillInterviewPanel, TechSkillSignalsPanel } from './TechSkillHoverPanels';
import './TechSkillHover.css';

export { useSkillVocabulary };

type HoverTab = 'overview' | 'signals' | 'interview' | 'cheatsheet';

function openLearnRoute(event: MouseEvent<HTMLAnchorElement>, href: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  navigateToAppUrl(href);
}

/** Popover body: what the skill is, what to know about it, and where to read more. */
export function TechSkillHoverBody({
  skillKey,
  onAddSkill,
  inResume,
}: {
  skillKey: string;
  onAddSkill?: (skillName: string) => void;
  inResume?: boolean;
}) {
  const runtime = useAppRuntime();
  const { encyclopediaOn } = useSkillVocabulary();
  const [pivotedKey, setPivotedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<HoverTab>('overview');

  useEffect(() => {
    setPivotedKey(null);
    setActiveTab('overview');
  }, [skillKey]);

  const effectiveKey = pivotedKey ?? skillKey;
  const entry = encyclopediaOn ? skillEntryFor(effectiveKey, runtime) : null;
  const label = entry?.name || skillLabel(effectiveKey, runtime);
  const summary = entry?.summary || `${label} — a technology this mentions.`;
  const signals = entry?.resumeSignals ?? null;
  const reviewPoints = entry?.reviewPoints?.slice(0, 3) ?? [];
  const whenToUse = entry?.whenToUse?.slice(0, 2) ?? [];
  const interviewQuestions = entry?.interviewQuestions?.slice(0, 3) ?? [];
  const interviewAngles = entry?.interviewAngles?.slice(0, 2) ?? [];
  const pitfalls = entry?.pitfalls?.slice(0, 2) ?? [];
  const cheatSheet = entry?.cheatSheet?.slice(0, 3) ?? [];
  const related = entry?.related?.slice(0, 5) ?? [];

  const hasSignalsTab = Boolean(
    signals &&
    (signals.expertiseLevels.length > 0 ||
      signals.strongBulletPatterns.length > 0 ||
      signals.weakBulletFlags.length > 0),
  );
  const hasInterviewTab =
    interviewQuestions.length > 0 || interviewAngles.length > 0 || pitfalls.length > 0;
  const hasCheatSheetTab = cheatSheet.length > 0;
  const techHref = entry ? `${pagePath('tech')}/${encodeURIComponent(entry.id)}` : null;
  const practiceHref = techHref ? `${techHref}?tab=theory` : null;

  return (
    <div className="tech-skill-hover">
      {/* Header */}
      <div className="tech-skill-hover__header">
        <div className="flex items-center gap-2 min-w-0">
          <span className="tech-skill-hover__icon-badge">
            <TechSkillIcon
              skillId={skillIdFor(effectiveKey, runtime) ?? entry?.id ?? undefined}
              lucideName={entry?.icon}
              size="sm"
            />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <strong className="tech-skill-hover__term">{label}</strong>
              {entry?.kind && entry.kind !== 'skill' ? (
                <span className="tech-skill-hover__kind">{entry.kind}</span>
              ) : null}
              {pivotedKey ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => {
                    setPivotedKey(null);
                    setActiveTab('overview');
                  }}
                  className="text-[12px] font-semibold text-accent hover:underline ml-auto"
                >
                  ← Back to {skillLabel(skillKey)}
                </button>
              ) : null}
            </div>
            {entry?.categoryIds && entry.categoryIds.length > 0 ? (
              <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                {entry.categoryIds.slice(0, 3).map((cat) => (
                  <span key={cat} className="tech-skill-hover__cat-pill">
                    {cat}
                  </span>
                ))}
              </div>
            ) : encyclopediaOn && !entry ? (
              <div className="mt-0.5">
                <span className="tech-skill-hover__cat-pill">Not in Encyclopedia yet</span>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Micro-tabs when rich encyclopedia data is present */}
      {entry && (hasSignalsTab || hasInterviewTab || hasCheatSheetTab) ? (
        <div
          className="tech-skill-hover__tabs"
          role="tablist"
          aria-label="Skill insights"
          onKeyDown={(event) => rovingKeyDown(event, '[role="tab"]', { orientation: 'horizontal' })}
        >
          <button
            tabIndex={activeTab === 'overview' ? 0 : -1}
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            onClick={() => setActiveTab('overview')}
            className={cn(
              'tech-skill-hover__tab',
              activeTab === 'overview' && 'tech-skill-hover__tab--active',
            )}
          >
            <BookOpenIcon className="h-3 w-3" aria-hidden />
            Overview
          </button>
          {hasSignalsTab ? (
            <button
              tabIndex={activeTab === 'signals' ? 0 : -1}
              type="button"
              role="tab"
              aria-selected={activeTab === 'signals'}
              onClick={() => setActiveTab('signals')}
              className={cn(
                'tech-skill-hover__tab',
                activeTab === 'signals' && 'tech-skill-hover__tab--active',
              )}
            >
              <FileTextIcon className="h-3 w-3" aria-hidden />
              Resume Signals
            </button>
          ) : null}
          {hasInterviewTab ? (
            <button
              tabIndex={activeTab === 'interview' ? 0 : -1}
              type="button"
              role="tab"
              aria-selected={activeTab === 'interview'}
              onClick={() => setActiveTab('interview')}
              className={cn(
                'tech-skill-hover__tab',
                activeTab === 'interview' && 'tech-skill-hover__tab--active',
              )}
            >
              <MessageSquareIcon className="h-3 w-3" aria-hidden />
              Interview & Pitfalls
            </button>
          ) : null}
          {hasCheatSheetTab ? (
            <button
              tabIndex={activeTab === 'cheatsheet' ? 0 : -1}
              type="button"
              role="tab"
              aria-selected={activeTab === 'cheatsheet'}
              onClick={() => setActiveTab('cheatsheet')}
              className={cn(
                'tech-skill-hover__tab',
                activeTab === 'cheatsheet' && 'tech-skill-hover__tab--active',
              )}
            >
              <SparklesIcon className="h-3 w-3" aria-hidden />
              Terms ({cheatSheet.length})
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Tab Body: Overview */}
      {activeTab === 'overview' ? (
        <>
          <span className="tech-skill-hover__what">{summary}</span>

          {whenToUse.length > 0 ? (
            <div className="tech-skill-hover__section">
              <span className="tech-skill-hover__know-label">When to use</span>
              <ul className="space-y-1 text-[12px] text-ink2">
                {whenToUse.map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <CheckCircle2Icon className="mt-0.5 h-3 w-3 shrink-0 text-good" aria-hidden />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {reviewPoints.length > 0 ? (
            <span className="tech-skill-hover__know">
              <span className="tech-skill-hover__know-label">Know / say</span>
              {reviewPoints.map((rp) => (
                <span key={rp.point}>
                  <span className="font-semibold text-ink">{rp.point}</span>
                  {rp.detail ? <span className="text-ink3"> — {rp.detail}</span> : null}
                </span>
              ))}
            </span>
          ) : null}

          {related.length > 0 ? (
            <div className="tech-skill-hover__section">
              <span className="tech-skill-hover__know-label">Connected stack</span>
              <div className="flex flex-wrap gap-1">
                {related.map((rel) => {
                  const relName = skillLabel(rel.toId);
                  return (
                    <button
                      tabIndex={0}
                      key={`${rel.kind}-${rel.toId}`}
                      type="button"
                      onClick={() => {
                        setPivotedKey(rel.toId);
                        setActiveTab('overview');
                      }}
                      className="tech-skill-hover__rel-chip"
                      title={`Inspect ${relName} (${rel.kind.replace('_', ' ')})`}
                    >
                      <TechSkillIcon skillId={rel.toId} size="2xs" />
                      <span>{relName}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      {/* Tab Body: Resume Signals */}
      {activeTab === 'signals' && signals ? <TechSkillSignalsPanel signals={signals} /> : null}

      {/* Tab Body: Interview & Pitfalls */}
      {activeTab === 'interview' ? (
        <TechSkillInterviewPanel
          interviewQuestions={interviewQuestions}
          interviewAngles={interviewAngles}
          pitfalls={pitfalls}
        />
      ) : null}

      {/* Tab Body: Cheat Sheet */}
      {activeTab === 'cheatsheet' ? (
        <div className="tech-skill-hover__section">
          <span className="tech-skill-hover__know-label">Core concepts & vocabulary</span>
          <div className="divide-y divide-edge/60">
            {cheatSheet.map((cs) => (
              <div key={cs.term} className="py-1.5 first:pt-0 last:pb-0">
                <code className="font-mono text-[12px] font-semibold text-ink">{cs.term}</code>
                <div className="mt-0.5 text-[12px] text-ink2">{cs.meaning}</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Footer Actions */}
      {(onAddSkill && !inResume) || (encyclopediaOn && techHref && practiceHref) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-edge/60">
          {encyclopediaOn && techHref && practiceHref ? (
            <div className="flex items-center gap-2.5 text-[12px]">
              <a
                href={techHref}
                onClick={(e) => openLearnRoute(e, techHref)}
                className="inline-flex items-center gap-0.5 font-medium text-ink2 hover:text-ink hover:underline"
              >
                Open in Encyclopedia
                <ArrowUpRightIcon className="h-3 w-3" aria-hidden />
              </a>
              <a
                href={practiceHref}
                onClick={(e) => openLearnRoute(e, practiceHref)}
                className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
              >
                Practice Qs
                <ArrowUpRightIcon className="h-3 w-3" aria-hidden />
              </a>
            </div>
          ) : (
            <span />
          )}
          {onAddSkill && !inResume ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => onAddSkill(label)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-edge bg-panel px-2 text-[12px] font-medium text-ink2 transition-colors hover:bg-panel2 hover:text-ink"
            >
              <PlusIcon className="h-3 w-3" aria-hidden />
              Add to Résumé
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Inert inline mark for description text (prep-style bold + info icon). */
export function SkillTextMark({ phrase, skillKey }: { phrase: string; skillKey: string }) {
  return (
    <mark
      className="tech-skill-mark"
      tabIndex={0}
      data-entity="skill"
      data-entity-key={skillKey}
      aria-haspopup="dialog"
    >
      {phrase}
      <InfoIcon className="tech-skill-mark__icon" aria-hidden />
    </mark>
  );
}

/** Inert stack chip mark, optionally led by the skill's encyclopedia icon. */
export function SkillChipMark({
  name,
  withIcon = false,
  missing,
  showInfo = true,
  className,
}: {
  name: string;
  /** Lead with Learn's TechSkillIcon (brand mark when the encyclopedia has one). */
  withIcon?: boolean;
  /** Destructive styling for gap / missing skills. */
  missing?: boolean | undefined;
  showInfo?: boolean;
  className?: string;
}) {
  const runtime = useAppRuntime();
  const label = skillLabel(name, runtime);
  return (
    <span
      className={cn('tech-skill-chip-mark', missing && 'tech-skill-chip-mark--missing', className)}
      tabIndex={0}
      data-entity="skill"
      data-entity-key={name}
      aria-haspopup="dialog"
      aria-label={missing ? `${label} (missing)` : label}
    >
      {withIcon ? (
        <TechSkillIcon
          skillId={skillIdFor(name, runtime) ?? undefined}
          lucideName={skillEntryFor(name, runtime)?.icon}
          size="2xs"
        />
      ) : null}
      <span className="truncate">{label}</span>
      {showInfo ? <InfoIcon className="tech-skill-chip-mark__icon" aria-hidden /> : null}
    </span>
  );
}

/** Wrap skill mentions in SkillTextMark (longest match wins on overlap). */
export function highlightJobSkills(
  text: string,
  runtime?: Parameters<typeof findSkillSpans>[1],
): ReactNode {
  if (!text) return text;
  const spans = findSkillSpans(text, runtime);
  if (spans.length === 0) return text;

  const nodes: ReactNode[] = [];
  let cursor = 0;
  spans.forEach((span, index) => {
    if (span.start > cursor) {
      nodes.push(<span key={`t-${cursor}`}>{text.slice(cursor, span.start)}</span>);
    }
    nodes.push(
      <SkillTextMark
        key={`s-${span.start}-${index}`}
        phrase={text.slice(span.start, span.end)}
        skillKey={span.skill}
      />,
    );
    cursor = span.end;
  });
  if (cursor < text.length) {
    nodes.push(<span key={`t-${cursor}`}>{text.slice(cursor)}</span>);
  }
  return nodes;
}

function entityFrom(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>('[data-entity="skill"]');
}

function escapeAttr(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : value.replace(/["\\]/g, '\\$&');
}

const SkillHoverContext = createContext<HoverCardController | null>(null);

/**
 * Owns the single HoverCardPanel for job-detail skill marks. Wrap the drawer
 * body; put SkillHoverZone only around surfaces that contain marks.
 */
export function SkillHoverProvider({ children }: { children: ReactNode }) {
  useSkillVocabulary();
  const controller = useHoverCardController();
  const { active, hoverClose, holdOpen, focusOpen, pinToggle, close } = controller;
  const rootRef = useRef<HTMLDivElement>(null);

  // Catalog/intel re-renders remount marks — re-anchor or close the open card.
  useEffect(() => {
    if (!active || active.anchor.isConnected) return;
    const next = rootRef.current?.querySelector<HTMLElement>(
      `[data-entity="${escapeAttr(active.kind)}"][data-entity-key="${escapeAttr(active.key)}"]`,
    );
    if (!next) {
      close();
      return;
    }
    if (active.pinned) pinToggle(next, active.kind, active.key);
    else focusOpen(next, active.kind, active.key);
  });

  const activeAnchor = active?.anchor;
  useEffect(() => {
    if (!activeAnchor) return;
    activeAnchor.setAttribute('aria-expanded', 'true');
    return () => activeAnchor.setAttribute('aria-expanded', 'false');
  }, [activeAnchor]);

  return (
    <SkillHoverContext.Provider value={controller}>
      <div ref={rootRef}>
        {children}
        {active?.key ? (
          <HoverCardPanel
            active={active}
            onClose={close}
            onHoldOpen={holdOpen}
            onRelease={hoverClose}
            width={352}
            aria-label={`About ${active.key}`}
          >
            <TechSkillHoverBody skillKey={active.key} />
          </HoverCardPanel>
        ) : null}
      </div>
    </SkillHoverContext.Provider>
  );
}

/**
 * Delegating zone for skill marks. Must sit under SkillHoverProvider.
 * Keep this off pipeline/kit controls so form clicks stay clean.
 */
export function SkillHoverZone({
  children,
  className,
}: {
  children: ReactNode;
  className?: string | undefined;
}) {
  const controller = useContext(SkillHoverContext);
  if (!controller) {
    return <div className={cn(className)}>{children}</div>;
  }
  const { hoverOpen, hoverClose, focusOpen, pinToggle } = controller;

  const onPointerOver = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const el = entityFrom(e.target);
    if (el) hoverOpen(el, 'skill', el.dataset.entityKey ?? '');
  };
  const onPointerOut = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const el = entityFrom(e.target);
    if (!el) return;
    if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
    hoverClose();
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const el = entityFrom(e.target);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    pinToggle(el, 'skill', el.dataset.entityKey ?? '');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = entityFrom(e.target);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    pinToggle(el, 'skill', el.dataset.entityKey ?? '');
  };
  const onFocusCapture = (e: FocusEvent<HTMLDivElement>) => {
    const el = entityFrom(e.target);
    if (el) focusOpen(el, 'skill', el.dataset.entityKey ?? '');
  };
  const onBlurCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (entityFrom(e.target)) hoverClose();
  };

  return (
    <div
      className={cn(className)}
      onPointerOver={onPointerOver}
      onPointerOut={onPointerOut}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
    >
      {children}
    </div>
  );
}
