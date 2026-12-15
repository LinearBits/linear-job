import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from 'react';

export type SwipeDirection = 'left' | 'right';

/** Drag distance (px) past which a release commits the swipe. */
const SWIPE_THRESHOLD = 110;
/** Movement (px) before a press becomes a drag, so clicks and taps stay clicks. */
const DRAG_SLOP = 8;

const INTERACTIVE = 'button, a, input, select, textarea, label, [role="button"], [data-no-swipe]';

interface DragState {
  pointerId: number;
  x0: number;
  y0: number;
  dx: number;
  active: boolean;
}

/**
 * Tinder-style horizontal drag for the top card of a deck. It writes
 * `--swipe-x`, `--swipe-rot`, `--swipe-approve` and `--swipe-decline` on the
 * card straight to the DOM (no re-render per pointer move); a release past the
 * threshold calls `onSwipe`, anything short of it springs back. Presses that
 * start on a control, or that move vertically first, are left to the page.
 */
export function useSwipeCard({
  onSwipe,
  disabled = false,
}: {
  onSwipe: (direction: SwipeDirection) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const drag = useRef<DragState | null>(null);
  const onSwipeRef = useRef(onSwipe);
  onSwipeRef.current = onSwipe;

  const setOffset = useCallback((dx: number) => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--swipe-x', `${dx}px`);
    el.style.setProperty('--swipe-rot', `${dx / 18}deg`);
    el.style.setProperty('--swipe-approve', String(Math.max(0, Math.min(1, dx / SWIPE_THRESHOLD))));
    el.style.setProperty(
      '--swipe-decline',
      String(Math.max(0, Math.min(1, -dx / SWIPE_THRESHOLD))),
    );
  }, []);

  const reset = useCallback(() => {
    drag.current = null;
    ref.current?.removeAttribute('data-dragging');
    setOffset(0);
  }, [setOffset]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (disabled || event.button !== 0 || !event.isPrimary) return;
      if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return;
      drag.current = {
        pointerId: event.pointerId,
        x0: event.clientX,
        y0: event.clientY,
        dx: 0,
        active: false,
      };
    },
    [disabled],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const state = drag.current;
      if (!state || state.pointerId !== event.pointerId) return;
      const dx = event.clientX - state.x0;
      const dy = event.clientY - state.y0;
      if (!state.active) {
        if (Math.abs(dx) < DRAG_SLOP && Math.abs(dy) < DRAG_SLOP) return;
        if (Math.abs(dy) > Math.abs(dx)) {
          // A vertical gesture is a scroll; let the page have it.
          drag.current = null;
          return;
        }
        state.active = true;
        ref.current?.setAttribute('data-dragging', '');
        try {
          ref.current?.setPointerCapture(event.pointerId);
        } catch {
          // Capture can fail on synthetic events; dragging still works without it.
        }
      }
      state.dx = dx;
      setOffset(dx);
    },
    [setOffset],
  );

  const finish = useCallback(
    (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      const state = drag.current;
      if (!state || state.pointerId !== event.pointerId) return;
      drag.current = null;
      if (!state.active) return;
      ref.current?.removeAttribute('data-dragging');
      if (!cancelled && Math.abs(state.dx) >= SWIPE_THRESHOLD) {
        onSwipeRef.current(state.dx > 0 ? 'right' : 'left');
        return;
      }
      setOffset(0);
    },
    [setOffset],
  );

  return {
    ref,
    reset,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: ReactPointerEvent<HTMLElement>) => finish(event, false),
      onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => finish(event, true),
    },
  };
}
