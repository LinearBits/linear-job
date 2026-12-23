import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';

/** Scroll offsets by history entry, so Back/Forward land where you left. */
const SCROLL_POSITIONS_TOKEN = createRuntimeToken<Map<string, number>>('jobs/scroll-positions');
const MAX_ENTRIES = 60;
const RESTORE_WINDOW_MS = 2000;
const RESTORE_STEP_MS = 50;

function getPositions(runtime: AppRuntime): Map<string, number> {
  return runtime.get(SCROLL_POSITIONS_TOKEN, (rt) => {
    const map = new Map<string, number>();
    rt.onAccountReset(() => map.clear());
    return map;
  });
}

function remember(positions: Map<string, number>, key: string, top: number): void {
  positions.delete(key);
  positions.set(key, top);
  if (positions.size > MAX_ENTRIES) {
    const oldest = positions.keys().next().value;
    if (oldest !== undefined) positions.delete(oldest);
  }
}

/** Test seam: forget every remembered offset on the given runtime. */
export function resetJobsScrollMemory(runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) getPositions(runtime).clear();
}

/**
 * Makes a Jobs page's own scroller behave like a native page:
 *
 * - **A new page starts at the top**, even when its frame is shared with the
 *   last one; a query-only change keeps the place.
 * - **Back/Forward restore** the offset the entry was left at (Jobs scrolls an
 *   inner frame, so the browser's own restoration never sees it). Lists that
 *   load after mount are waited for, a URL the page replaces while settling
 *   keeps the restore going, and any wheel, touch or key from the user stops it.
 * - **`--jobs-scroller-h`** is kept on the frame: its visible height, for
 *   sticky side columns that must fit the frame rather than the viewport (the
 *   nav and section bar sit above it, so `100dvh` overshoots).
 */
export function useJobsScrollFrame(ref: RefObject<HTMLElement | null>): void {
  const runtime = useAppRuntime();
  const positions = getPositions(runtime);
  const location = useLocation();
  const navigationType = useNavigationType();
  const keyRef = useRef(location.key);
  const pathRef = useRef(location.pathname);
  const restoreRef = useRef<{ timer: number; cancel: () => void } | null>(null);

  // Offsets are written as the user scrolls — never on unmount, when the frame
  // is already detached and reads 0.
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    const onScroll = () => remember(positions, keyRef.current, frame.scrollTop);
    const stopRestore = () => restoreRef.current?.cancel();
    frame.addEventListener('scroll', onScroll, { passive: true });
    frame.addEventListener('wheel', stopRestore, { passive: true });
    frame.addEventListener('touchstart', stopRestore, { passive: true });
    frame.addEventListener('keydown', stopRestore);
    return () => {
      frame.removeEventListener('scroll', onScroll);
      frame.removeEventListener('wheel', stopRestore);
      frame.removeEventListener('touchstart', stopRestore);
      frame.removeEventListener('keydown', stopRestore);
      restoreRef.current?.cancel();
    };
  }, [positions, ref]);

  useLayoutEffect(() => {
    const frame = ref.current;
    const previousKey = keyRef.current;
    const previousPath = pathRef.current;
    keyRef.current = location.key;
    pathRef.current = location.pathname;
    if (!frame) return;
    if (navigationType === 'REPLACE' && previousPath === location.pathname) {
      // Same page, refined URL: the entry keeps its place.
      if (previousKey !== location.key) remember(positions, location.key, frame.scrollTop);
      return;
    }
    restoreRef.current?.cancel();
    if (navigationType === 'PUSH' || navigationType === 'REPLACE') {
      // A frame that outlives a route change (a shared layout) must not carry
      // the old page's offset onto the new one. Query-only pushes — opening a
      // job's dialog over the results — keep their place.
      if (previousPath !== location.pathname) {
        frame.scrollTop = 0;
      }
      remember(positions, location.key, frame.scrollTop);
      return;
    }
    if (navigationType !== 'POP') return;
    const target = positions.get(location.key) ?? 0;
    if (target <= 0) {
      frame.scrollTop = 0;
      return;
    }
    const started = Date.now();
    const state = {
      timer: 0,
      cancel: () => {
        window.clearTimeout(state.timer);
        if (restoreRef.current === state) restoreRef.current = null;
      },
    };
    restoreRef.current = state;
    const step = () => {
      if (restoreRef.current !== state) return;
      frame.scrollTop = target;
      if (Math.abs(frame.scrollTop - target) > 2 && Date.now() - started < RESTORE_WINDOW_MS) {
        state.timer = window.setTimeout(step, RESTORE_STEP_MS);
      } else {
        state.cancel();
      }
    };
    step();
  }, [location.key, location.pathname, navigationType, positions, ref]);

  useEffect(() => {
    const frame = ref.current;
    if (!frame || typeof ResizeObserver === 'undefined') return;
    const sync = () => frame.style.setProperty('--jobs-scroller-h', `${frame.clientHeight}px`);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [ref]);
}
