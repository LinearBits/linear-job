// Hover-intent popover primitive for many inert trigger elements (e.g. the
// interactive resume preview's entity spans). Triggers carry no handlers —
// a delegating container calls the controller, and one portal panel follows
// whichever anchor is active. Composes the shared useAnchoredPopover for
// positioning, viewport flip, scroll repositioning, outside-dismiss and
// Escape.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useAnchoredPopover } from '@linearbits/shared/ui/useAnchoredPopover';

interface HoverCardActive {
  kind: string;
  key: string;
  anchor: HTMLElement;
  /** Pinned cards (click/Enter/tap) ignore hover-out and close only on Escape/outside/toggle. */
  pinned: boolean;
}

export interface HoverCardController {
  active: HoverCardActive | null;
  /** Delayed open (hover intent); instant re-anchor while already open. */
  hoverOpen: (anchor: HTMLElement, kind: string, key: string) => void;
  /** Grace-delayed close so the pointer can travel into the panel. */
  hoverClose: () => void;
  /** Cancel a pending close (pointer/focus entered the panel). */
  holdOpen: () => void;
  /** Immediate unpinned open (keyboard focus on a trigger). */
  focusOpen: (anchor: HTMLElement, kind: string, key: string) => void;
  /** Click/tap/Enter: sticky open, or close when already pinned on this anchor. */
  pinToggle: (anchor: HTMLElement, kind: string, key: string) => void;
  close: () => void;
}

export function useHoverCardController(opts?: {
  openDelayMs?: number;
  closeDelayMs?: number;
}): HoverCardController {
  const openDelayMs = opts?.openDelayMs ?? 250;
  const closeDelayMs = opts?.closeDelayMs ?? 250;

  const [active, setActive] = useState<HoverCardActive | null>(null);
  const activeRef = useRef<HoverCardActive | null>(null);
  activeRef.current = active;
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelOpen = useCallback(() => {
    if (openTimer.current != null) {
      clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  }, []);
  const cancelClose = useCallback(() => {
    if (closeTimer.current != null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      cancelOpen();
      cancelClose();
    },
    [cancelOpen, cancelClose],
  );

  const close = useCallback(() => {
    cancelOpen();
    cancelClose();
    setActive(null);
  }, [cancelOpen, cancelClose]);

  const hoverOpen = useCallback(
    (anchor: HTMLElement, kind: string, key: string) => {
      cancelClose();
      const current = activeRef.current;
      if (current?.pinned) return;
      if (current) {
        // Already warm — re-anchor without the intent delay.
        cancelOpen();
        if (current.anchor !== anchor || current.kind !== kind || current.key !== key) {
          setActive({ kind, key, anchor, pinned: false });
        }
        return;
      }
      cancelOpen();
      openTimer.current = setTimeout(() => {
        openTimer.current = null;
        if (activeRef.current?.pinned) return;
        setActive({ kind, key, anchor, pinned: false });
      }, openDelayMs);
    },
    [cancelClose, cancelOpen, openDelayMs],
  );

  const hoverClose = useCallback(() => {
    cancelOpen();
    if (!activeRef.current || activeRef.current.pinned) return;
    cancelClose();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      if (activeRef.current?.pinned) return;
      setActive(null);
    }, closeDelayMs);
  }, [cancelOpen, cancelClose, closeDelayMs]);

  const holdOpen = useCallback(() => {
    cancelClose();
  }, [cancelClose]);

  const focusOpen = useCallback(
    (anchor: HTMLElement, kind: string, key: string) => {
      cancelClose();
      cancelOpen();
      if (activeRef.current?.pinned) return;
      setActive({ kind, key, anchor, pinned: false });
    },
    [cancelClose, cancelOpen],
  );

  const pinToggle = useCallback(
    (anchor: HTMLElement, kind: string, key: string) => {
      cancelOpen();
      cancelClose();
      const current = activeRef.current;
      if (current?.pinned && current.anchor === anchor) {
        setActive(null);
        return;
      }
      setActive({ kind, key, anchor, pinned: true });
    },
    [cancelOpen, cancelClose],
  );

  return { active, hoverOpen, hoverClose, holdOpen, focusOpen, pinToggle, close };
}

interface HoverCardPanelProps {
  active: HoverCardActive;
  onClose: () => void;
  onHoldOpen: () => void;
  onRelease: () => void;
  /** The panel's element id, for the anchor's `aria-controls`. */
  id?: string | undefined;
  /** Panel width in px. */
  width?: number;
  'aria-label': string;
  children: ReactNode;
}

/**
 * The single portal panel for a controller. Remounts internally whenever the
 * active entity or its anchor element changes so the anchored position
 * re-measures against the new anchor.
 */
export function HoverCardPanel(props: HoverCardPanelProps) {
  const { kind, key, anchor } = props.active;
  // Two mentions of one entity share a kind and key, so count anchors as well.
  const [at, setAt] = useState({ anchor, visit: 0 });
  if (at.anchor !== anchor) setAt({ anchor, visit: at.visit + 1 });
  return <HoverCardPanelInner key={`${kind}:${key}:${at.visit}`} {...props} />;
}

/** Room a card wants before it is worth opening on the side it prefers. */
const COMFORTABLE_HEIGHT_PX = 420;

function roomierSide(anchor: HTMLElement): 'above' | 'below' {
  const { top, bottom } = anchor.getBoundingClientRect();
  const below = window.innerHeight - bottom;
  return below >= COMFORTABLE_HEIGHT_PX || below >= top ? 'below' : 'above';
}

function HoverCardPanelInner({
  active,
  onClose,
  onHoldOpen,
  onRelease,
  id,
  width = 340,
  'aria-label': ariaLabel,
  children,
}: HoverCardPanelProps) {
  const anchorRef = useRef<HTMLElement | null>(active.anchor);
  anchorRef.current = active.anchor;
  const [placement] = useState(() => roomierSide(active.anchor));

  const { panelRef, pos, panelStyle } = useAnchoredPopover({
    open: true,
    onClose,
    anchorRef,
    align: 'center',
    placement,
    panelWidth: width,
    gap: 8,
  });

  // Keyboard access: a pinned (click/Enter) open moves focus into the panel so
  // its links are Tab-reachable; on close, focus returns to the anchor when it
  // was still inside the panel. Layout effect on purpose: its cleanup runs
  // while the portal node is still attached (passive cleanup would run after
  // detach, when focus has already fallen back to body). Gated on pos: the
  // portal (and panelRef) only exists once positioned.
  const pinned = active.pinned;
  const rendered = pos != null;
  useLayoutEffect(() => {
    if (!rendered) return;
    if (pinned) panelRef.current?.focus();
    const panel = panelRef.current;
    const anchor = anchorRef.current;
    return () => {
      if (panel && panel.contains(document.activeElement) && anchor?.isConnected) {
        anchor.focus();
      }
    };
  }, [pinned, rendered, panelRef]);

  if (!pos || !panelStyle) return null;

  return createPortal(
    <div
      ref={panelRef}
      id={id}
      role="dialog"
      aria-label={ariaLabel}
      tabIndex={-1}
      style={panelStyle}
      className="fixed z-[200] overflow-y-auto overscroll-contain rounded-xl border border-edge bg-panel shadow-theme-xl ring-1 ring-accent/10 backdrop-blur-xl outline-none animate-auth-popover-in"
      onPointerEnter={onHoldOpen}
      onPointerLeave={onRelease}
      onFocusCapture={onHoldOpen}
    >
      {children}
    </div>,
    document.body,
  );
}
