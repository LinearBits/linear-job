import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { HoverCardPanel, useHoverCardController } from '@/lib/chrome/hoverCard';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import type { ResumeMapping } from '@/platform/api/resumesApi';
import { TermFinderContext } from './InsightText';
import { TermInsightCard } from './TermInsightCard';
import type { InsightAudience } from './termInsight';
import { createTermFinder, type TermFinder } from './terms';
import { textEntityAtPoint } from './textEntityAtPoint';
import { useSkillVocabulary } from '@/shell/resume-insight/useSkillVocabulary';
import './resumeInsight.css';

interface ActiveTerm {
  kind: string;
  key: string;
}

export interface ResumeInsightLayerProps {
  resume: Partial<ResumeMapping>;
  audience: InsightAudience;
  className?: string | undefined;
  /** Load the encyclopedia with the page rather than on the first sign of interest. */
  eager?: boolean | undefined;
  /** Mark job titles too. Only useful with a `renderCard` that explains them. */
  titles?: boolean | undefined;
  /** Leave plain clicks to the content (editable text); Alt-click pins a card. */
  allowClickThrough?: boolean | undefined;
  /** Explain terms in unmarked text by reading the word under the pointer. */
  textHover?: boolean | undefined;
  /** Someone is about to read a card; a good moment to fetch what it needs. */
  onInterest?: (() => void) | undefined;
  onAddQuestion?: ((question: string) => void) | undefined;
  isAdded?: ((question: string) => boolean) | undefined;
  /** Replaces the standard card. */
  renderCard?: ((term: ActiveTerm, finder: TermFinder) => ReactNode) | undefined;
  cardWidth?: number | undefined;
  children: ReactNode;
}

function markFrom(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>('[data-entity]');
}

function selectorFor({ kind, key }: ActiveTerm): string {
  const escape = (value: string) =>
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(value)
      : value.replace(/["\\]/g, '\\$&');
  return `[data-entity="${escape(kind)}"][data-entity-key="${escape(key)}"]`;
}

/**
 * Makes any drawing of a résumé explain itself. The marks inside are inert:
 * this one layer hears every hover, focus, tap and key press, and moves a
 * single card between them.
 */
export function ResumeInsightLayer({
  resume,
  audience,
  className,
  eager = false,
  titles = false,
  allowClickThrough = false,
  textHover = allowClickThrough,
  onInterest,
  onAddQuestion,
  isAdded,
  renderCard,
  cardWidth = 384,
  children,
}: ResumeInsightLayerProps) {
  const runtime = useAppRuntime();
  const { active, hoverOpen, hoverClose, holdOpen, focusOpen, pinToggle, close } =
    useHoverCardController();
  const [interested, setInterested] = useState(false);
  const { version } = useSkillVocabulary(eager || interested);
  const finder = useMemo(
    () => createTermFinder(resume, { titles, runtime }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new vocabulary changes what the finder recognizes
    [resume.glossary, resume.skills, runtime, titles, version],
  );

  const cardId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  // A marker over a term in unmarked text: the card's anchor, and the hover cue.
  const ghostRef = useRef<HTMLSpanElement>(null);
  const ghostId = useRef('');
  const frame = useRef(0);
  const [ghostBox, setGhostBox] = useState<DOMRect | null>(null);

  const noteInterest = () => {
    if (!interested) setInterested(true);
    onInterest?.();
  };

  const dropGhost = () => {
    if (!ghostId.current) return;
    ghostId.current = '';
    setGhostBox(null);
    hoverClose();
  };
  useEffect(() => {
    if (!ghostBox) return;
    // The marker is fixed to the viewport: any scroll would leave it behind.
    const onScroll = () => {
      ghostId.current = '';
      setGhostBox(null);
      hoverClose();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [ghostBox, hoverClose]);
  useEffect(() => () => window.cancelAnimationFrame(frame.current), []);

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || markFrom(e.target)) return;
    const { clientX, clientY } = e;
    window.cancelAnimationFrame(frame.current);
    frame.current = window.requestAnimationFrame(() => {
      const root = containerRef.current;
      const hit = root ? textEntityAtPoint(root, clientX, clientY, finder.find) : null;
      if (!hit) {
        dropGhost();
        return;
      }
      const id = `${hit.kind}:${hit.key}`;
      setGhostBox(hit.rect);
      if (ghostId.current === id) return;
      ghostId.current = id;
      noteInterest();
      // The marker renders this frame; open once it is in the document.
      window.requestAnimationFrame(() => {
        if (ghostRef.current && ghostId.current === id) {
          hoverOpen(ghostRef.current, hit.kind, hit.key);
        }
      });
    });
  };

  // Live edits can replace the marks. Follow the same term to its new element
  // (keeping a pinned card pinned), or close when the term is gone.
  useEffect(() => {
    if (!active || active.anchor.isConnected) return;
    const next = containerRef.current?.querySelector<HTMLElement>(selectorFor(active));
    if (!next) close();
    else if (active.pinned) pinToggle(next, active.kind, active.key);
    else focusOpen(next, active.kind, active.key);
  });

  const activeAnchor = active?.anchor;
  useEffect(() => {
    if (!activeAnchor) return;
    // A dialog around the résumé leaves Escape to a popup its trigger names.
    activeAnchor.setAttribute('aria-expanded', 'true');
    activeAnchor.setAttribute('aria-controls', cardId);
    return () => {
      activeAnchor.setAttribute('aria-expanded', 'false');
      activeAnchor.removeAttribute('aria-controls');
    };
  }, [activeAnchor, cardId]);

  const withMark = (
    target: EventTarget | null,
    act: (mark: HTMLElement, kind: string, key: string) => void,
  ) => {
    const mark = markFrom(target);
    if (mark) act(mark, mark.dataset.entity ?? '', mark.dataset.entityKey ?? '');
    return Boolean(mark);
  };

  const onPointerOver = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' && withMark(e.target, hoverOpen)) noteInterest();
  };
  const onPointerOut = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const mark = markFrom(e.target);
    if (!mark) return;
    if (e.relatedTarget instanceof Node && mark.contains(e.relatedTarget)) return;
    hoverClose();
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (allowClickThrough && !e.altKey) return;
    if (!withMark(e.target, pinToggle)) return;
    e.preventDefault();
    noteInterest();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (allowClickThrough || (e.key !== 'Enter' && e.key !== ' ')) return;
    if (withMark(e.target, pinToggle)) e.preventDefault();
  };
  const onFocusCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (!allowClickThrough && withMark(e.target, focusOpen)) noteInterest();
  };
  const onBlurCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (!allowClickThrough && markFrom(e.target)) hoverClose();
  };

  return (
    <TermFinderContext value={finder}>
      <div
        ref={containerRef}
        className={className}
        onPointerOver={onPointerOver}
        onPointerOut={onPointerOut}
        onPointerMove={textHover ? onPointerMove : undefined}
        onPointerLeave={textHover ? dropGhost : undefined}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onFocusCapture={onFocusCapture}
        onBlurCapture={onBlurCapture}
      >
        {children}
      </div>
      {textHover && typeof document !== 'undefined'
        ? createPortal(
            <span
              ref={ghostRef}
              aria-hidden
              data-entity-ghost=""
              className="resume-entity-ghost"
              style={{
                display: ghostBox ? 'block' : 'none',
                left: ghostBox?.left ?? 0,
                top: ghostBox?.top ?? 0,
                width: ghostBox?.width ?? 0,
                height: ghostBox?.height ?? 0,
              }}
            />,
            document.body,
          )
        : null}
      {active ? (
        <HoverCardPanel
          active={active}
          id={cardId}
          onClose={close}
          onHoldOpen={holdOpen}
          onRelease={hoverClose}
          width={cardWidth}
          aria-label={
            active.kind === 'title' ? `About the role ${active.key}` : `About ${active.key}`
          }
        >
          {renderCard?.(active, finder) ?? (
            <TermInsightCard
              termKey={active.key}
              resume={resume}
              finder={finder}
              audience={audience}
              onAddQuestion={onAddQuestion}
              isAdded={isAdded}
            />
          )}
        </HoverCardPanel>
      ) : null}
    </TermFinderContext>
  );
}
