import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { MAX_RIGHT_WIDTH, MIN_RIGHT_WIDTH } from './studioStore';

/**
 * Dragging or arrow-keying the right dock's edge. The width while dragging
 * stays local; `setWidth` (localStorage + context) runs once on release
 * instead of on every pointermove.
 */
export function useDockResize(width: number, setWidth: (next: number) => void) {
  const [resizing, setResizing] = useState(false);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const endDragRef = useRef<(() => void) | null>(null);
  useEffect(() => () => endDragRef.current?.(), []);
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    endDragRef.current?.();
    setResizing(true);
    const startX = e.clientX;
    const startW = width;
    let latest = startW;
    let rafId: number | null = null;
    const onMove = (ev: PointerEvent) => {
      latest = Math.max(MIN_RIGHT_WIDTH, Math.min(MAX_RIGHT_WIDTH, startW + (startX - ev.clientX)));
      if (rafId === null)
        rafId = requestAnimationFrame(() => {
          rafId = null;
          setDragWidth(latest);
        });
    };
    const detach = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      endDragRef.current = null;
    };
    const onUp = () => {
      detach();
      setResizing(false);
      setDragWidth(null);
      if (latest !== startW) setWidth(latest);
    };
    endDragRef.current = detach;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const resizeByKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    // The dock sits on the right: ← widens it, → narrows it.
    const next =
      e.key === 'ArrowLeft'
        ? width + step
        : e.key === 'ArrowRight'
          ? width - step
          : e.key === 'Home'
            ? MIN_RIGHT_WIDTH
            : e.key === 'End'
              ? MAX_RIGHT_WIDTH
              : null;
    if (next == null) return;
    e.preventDefault();
    setWidth(Math.max(MIN_RIGHT_WIDTH, Math.min(MAX_RIGHT_WIDTH, next)));
  };

  return { resizing, railWidth: dragWidth ?? width, startResize, resizeByKey };
}
