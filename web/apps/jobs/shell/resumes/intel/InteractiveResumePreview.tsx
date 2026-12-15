// The interactive resume preview: renders ResumeTemplate with entity
// decoration on, delegates all entity interaction from the container (the
// spans themselves are inert — see EntitySpan), and drives one HoverCardPanel
// with the skill/title intel cards. Never used on export paths.

import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { HoverCardPanel, useHoverCardController } from '@jobs/components/hover-card';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import { ResumeTemplate } from '../ResumeTemplate';
import { prefetchResumeIntel } from './intelCache';
import { useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
import { SkillIntelCard } from './SkillIntelCard';
import { TitleIntelCard } from './TitleIntelCard';
import { textEntityAtPoint } from './textEntityAtPoint';

function entityFrom(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>('[data-entity]');
}

function SkillVocabularyPreloader() {
  useSkillVocabulary();
  return null;
}

export function ResumeEntityPopoverLayer({
  mapping,
  country = '',
  className,
  allowClickThrough = false,
  prefetchOnMount = true,
  onAddSkill,
  textHover = allowClickThrough,
  children,
}: {
  mapping: ResumeMapping;
  country?: string | undefined;
  className?: string | undefined;
  allowClickThrough?: boolean | undefined;
  prefetchOnMount?: boolean | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
  /**
   * Also explain skills and titles inside plain text (bullets, summary) by
   * reading the term under the pointer; on by default where text is editable.
   */
  textHover?: boolean | undefined;
  children: ReactNode;
}) {
  const { active, hoverOpen, hoverClose, holdOpen, focusOpen, pinToggle, close } =
    useHoverCardController();
  const containerRef = useRef<HTMLDivElement>(null);
  // A marker over the hovered term: the card's anchor, and the hover cue.
  const ghostRef = useRef<HTMLSpanElement>(null);
  const ghostId = useRef('');
  const frame = useRef(0);
  const [ghostBox, setGhostBox] = useState<DOMRect | null>(null);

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
    if (!textHover || e.pointerType === 'touch' || entityFrom(e.target)) return;
    const { clientX, clientY } = e;
    window.cancelAnimationFrame(frame.current);
    frame.current = window.requestAnimationFrame(() => {
      const root = containerRef.current;
      const hit = root ? textEntityAtPoint(root, clientX, clientY) : null;
      if (!hit) {
        dropGhost();
        return;
      }
      const id = `${hit.kind}:${hit.key}`;
      setGhostBox(hit.rect);
      if (ghostId.current === id) return;
      ghostId.current = id;
      if (!prefetchOnMount) prefetchResumeIntel(mapping, country);
      // The marker renders this frame; open once it is in the document.
      window.requestAnimationFrame(() => {
        if (ghostRef.current && ghostId.current === id) {
          hoverOpen(ghostRef.current, hit.kind, hit.key);
        }
      });
    });
  };

  // One batch roundtrip per distinct entity set; no-ops on unrelated edits.
  useEffect(() => {
    if (!prefetchOnMount) return;
    prefetchResumeIntel(mapping, country);
  }, [mapping, country, prefetchOnMount]);

  // Live edits can replace the template's DOM nodes. If the active card's
  // anchor was swapped out, re-anchor to the new element for the same entity
  // (keeping pin state) or close when the entity is gone.
  useEffect(() => {
    if (!active || active.anchor.isConnected) return;
    const esc = (v: string) =>
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(v)
        : v.replace(/["\\]/g, '\\$&');
    const next = containerRef.current?.querySelector<HTMLElement>(
      `[data-entity="${esc(active.kind)}"][data-entity-key="${esc(active.key)}"]`,
    );
    if (!next) {
      close();
      return;
    }
    if (active.pinned) pinToggle(next, active.kind, active.key);
    else focusOpen(next, active.kind, active.key);
  });

  // The spans are inert, so reflect the open card on the anchor for a11y + CSS.
  const activeAnchor = active?.anchor;
  useEffect(() => {
    if (!activeAnchor) return;
    activeAnchor.setAttribute('aria-expanded', 'true');
    return () => activeAnchor.setAttribute('aria-expanded', 'false');
  }, [activeAnchor]);

  const onPointerOver = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const el = entityFrom(e.target);
    if (el) {
      if (!prefetchOnMount) {
        prefetchResumeIntel(mapping, country);
      }
      hoverOpen(el, el.dataset.entity ?? '', el.dataset.entityKey ?? '');
    }
  };
  const onPointerOut = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const el = entityFrom(e.target);
    if (!el) return;
    // Still inside the same entity (e.g. crossing child text nodes) — not a leave.
    if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
    hoverClose();
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const el = entityFrom(e.target);
    if (!el) return;
    if (allowClickThrough && !e.altKey) {
      return;
    }
    e.preventDefault();
    pinToggle(el, el.dataset.entity ?? '', el.dataset.entityKey ?? '');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (allowClickThrough) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = entityFrom(e.target);
    if (!el) return;
    e.preventDefault();
    pinToggle(el, el.dataset.entity ?? '', el.dataset.entityKey ?? '');
  };
  const onFocusCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (allowClickThrough) return;
    const el = entityFrom(e.target);
    if (el) focusOpen(el, el.dataset.entity ?? '', el.dataset.entityKey ?? '');
  };
  const onBlurCapture = (e: FocusEvent<HTMLDivElement>) => {
    if (allowClickThrough) return;
    if (entityFrom(e.target)) hoverClose();
  };

  return (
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
      {(prefetchOnMount || Boolean(active)) && <SkillVocabularyPreloader />}
      {children}
      {textHover && typeof document !== 'undefined'
        ? createPortal(
            <span
              ref={ghostRef}
              aria-hidden
              data-entity-ghost=""
              style={{
                position: 'fixed',
                display: ghostBox ? 'block' : 'none',
                left: ghostBox?.left ?? 0,
                top: ghostBox?.top ?? 0,
                width: ghostBox?.width ?? 0,
                height: ghostBox?.height ?? 0,
                zIndex: 30,
                pointerEvents: 'none',
                borderRadius: 2,
                borderBottom:
                  '1px dotted color-mix(in oklab, var(--accent, #4f46e5) 75%, transparent)',
                background: 'color-mix(in oklab, var(--accent, #4f46e5) 10%, transparent)',
              }}
            />,
            document.body,
          )
        : null}
      {active && (
        <HoverCardPanel
          active={active}
          onClose={close}
          onHoldOpen={holdOpen}
          onRelease={hoverClose}
          width={416}
          aria-label={
            active.kind === 'title' ? `About the role ${active.key}` : `About ${active.key}`
          }
        >
          {active.kind === 'title' ? (
            <TitleIntelCard
              title={active.key}
              country={country}
              mapping={mapping}
              onAddSkill={onAddSkill}
            />
          ) : (
            <SkillIntelCard
              skillKey={active.key}
              mapping={mapping}
              country={country}
              onAddSkill={onAddSkill}
            />
          )}
        </HoverCardPanel>
      )}
    </div>
  );
}

export function InteractiveResumePreview({
  mapping,
  templateId,
  redactContact = false,
  className,
  templateClassName,
  country = '',
  xrayMode = false,
  onAddSkill,
}: {
  mapping: ResumeMapping;
  templateId?: string | undefined;
  redactContact?: boolean | undefined;
  className?: string | undefined;
  templateClassName?: string | undefined;
  country?: string | undefined;
  xrayMode?: boolean | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
}) {
  return (
    <ResumeEntityPopoverLayer
      mapping={mapping}
      country={country}
      className={className}
      onAddSkill={onAddSkill}
    >
      <ResumeTemplate
        interactive
        xrayMode={xrayMode}
        mapping={mapping}
        templateId={templateId}
        redactContact={redactContact}
        className={templateClassName}
      />
    </ResumeEntityPopoverLayer>
  );
}
