/** @vitest-environment happy-dom */
import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HoverCardPanel, useHoverCardController } from './hover-card';

function makeAnchor(): HTMLElement {
  const el = document.createElement('span');
  document.body.appendChild(el);
  return el;
}

describe('useHoverCardController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens only after the hover-intent delay', () => {
    const { result } = renderHook(() => useHoverCardController());
    const anchor = makeAnchor();
    act(() => result.current.hoverOpen(anchor, 'skill', 'React'));
    expect(result.current.active).toBeNull();
    act(() => vi.advanceTimersByTime(249));
    expect(result.current.active).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.active?.key).toBe('React');
    expect(result.current.active?.pinned).toBe(false);
  });

  it('holdOpen cancels a pending grace close', () => {
    const { result } = renderHook(() => useHoverCardController());
    const anchor = makeAnchor();
    act(() => result.current.hoverOpen(anchor, 'skill', 'React'));
    act(() => vi.advanceTimersByTime(250));
    act(() => result.current.hoverClose());
    act(() => result.current.holdOpen());
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.active?.key).toBe('React');
  });

  it('closes after the grace delay when not held', () => {
    const { result } = renderHook(() => useHoverCardController());
    act(() => result.current.hoverOpen(makeAnchor(), 'skill', 'React'));
    act(() => vi.advanceTimersByTime(250));
    act(() => result.current.hoverClose());
    act(() => vi.advanceTimersByTime(250));
    expect(result.current.active).toBeNull();
  });

  it('re-anchors instantly while warm', () => {
    const { result } = renderHook(() => useHoverCardController());
    const a = makeAnchor();
    const b = makeAnchor();
    act(() => result.current.hoverOpen(a, 'skill', 'React'));
    act(() => vi.advanceTimersByTime(250));
    act(() => result.current.hoverOpen(b, 'title', 'Engineer'));
    expect(result.current.active?.key).toBe('Engineer');
    expect(result.current.active?.anchor).toBe(b);
  });

  it('pinToggle opens immediately and toggles closed on the same anchor', () => {
    const { result } = renderHook(() => useHoverCardController());
    const anchor = makeAnchor();
    act(() => result.current.pinToggle(anchor, 'skill', 'Go'));
    expect(result.current.active?.pinned).toBe(true);
    act(() => result.current.hoverClose());
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.active?.key).toBe('Go');
    act(() => result.current.pinToggle(anchor, 'skill', 'Go'));
    expect(result.current.active).toBeNull();
  });
});

describe('HoverCardPanel', () => {
  it('portals a fixed dialog to document.body and closes on Escape', () => {
    const onClose = vi.fn();
    const anchor = makeAnchor();
    render(
      <HoverCardPanel
        active={{ kind: 'skill', key: 'React', anchor, pinned: false }}
        onClose={onClose}
        onHoldOpen={() => {}}
        onRelease={() => {}}
        aria-label="About React"
      >
        <p>card body</p>
      </HoverCardPanel>,
    );
    const dialog = screen.getByRole('dialog', { name: 'About React' });
    expect(dialog.className).toContain('fixed');
    expect(dialog.parentElement).toBe(document.body);
    expect(screen.getByText('card body')).toBeTruthy();

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('remounts (re-measures) when re-anchoring to a different element with the same key', () => {
    const a = makeAnchor();
    const b = makeAnchor();
    const props = {
      onClose: () => {},
      onHoldOpen: () => {},
      onRelease: () => {},
      'aria-label': 'About React',
    } as const;
    const { rerender } = render(
      <HoverCardPanel active={{ kind: 'skill', key: 'React', anchor: a, pinned: false }} {...props}>
        <p>body</p>
      </HoverCardPanel>,
    );
    const first = screen.getByRole('dialog', { name: 'About React' });
    rerender(
      <HoverCardPanel active={{ kind: 'skill', key: 'React', anchor: b, pinned: false }} {...props}>
        <p>body</p>
      </HoverCardPanel>,
    );
    const second = screen.getByRole('dialog', { name: 'About React' });
    expect(second).not.toBe(first);
  });

  it('moves focus into a pinned panel and restores it to the anchor on close', () => {
    const anchor = makeAnchor();
    anchor.tabIndex = 0;
    const { unmount } = render(
      <HoverCardPanel
        active={{ kind: 'skill', key: 'Go', anchor, pinned: true }}
        onClose={() => {}}
        onHoldOpen={() => {}}
        onRelease={() => {}}
        aria-label="About Go"
      >
        <p>body</p>
      </HoverCardPanel>,
    );
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'About Go' }));
    unmount();
    expect(document.activeElement).toBe(anchor);
  });
});
