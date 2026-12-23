/**
 * @vitest-environment happy-dom
 */
import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { resetJobsScrollMemory, useJobsScrollFrame } from './useJobsScrollFrame';

let navigate: ReturnType<typeof useNavigate>;
let runtime = createTestRuntime();

function Page({ name }: { name: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useJobsScrollFrame(ref);
  navigate = useNavigate();
  return (
    <div ref={ref} data-testid={`frame-${name}`} style={{ height: 100, overflowY: 'auto' }}>
      <div style={{ height: 2000 }}>{name}</div>
    </div>
  );
}

function renderApp() {
  runtime = createTestRuntime();
  return render(
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter initialEntries={['/a']}>
        <Routes>
          <Route path="/a" element={<Page name="a" />} />
          <Route path="/b" element={<Page name="b" />} />
        </Routes>
      </MemoryRouter>
    </RuntimeProvider>,
  );
}

function scrollFrame(name: string, top: number) {
  const frame = screen.getByTestId(`frame-${name}`);
  // happy-dom does not lay out; let scrollTop hold whatever is set.
  frame.scrollTop = top;
  frame.dispatchEvent(new Event('scroll'));
}

afterEach(() => {
  resetJobsScrollMemory(runtime);
  vi.useRealTimers();
});

describe('useJobsScrollFrame', () => {
  it('restores the offset an entry was left at on Back, not on a fresh visit', () => {
    renderApp();
    scrollFrame('a', 640);
    act(() => navigate('/b'));
    expect(screen.getByTestId('frame-b').scrollTop).toBe(0);
    scrollFrame('b', 120);

    act(() => navigate(-1));
    expect(screen.getByTestId('frame-a').scrollTop).toBe(640);

    act(() => navigate('/b'));
    expect(screen.getByTestId('frame-b').scrollTop).toBe(0);
  });

  it('keeps the place when the page replaces its own URL', () => {
    renderApp();
    scrollFrame('a', 300);
    act(() => navigate('/a?q=go', { replace: true }));
    act(() => navigate('/b'));
    act(() => navigate(-1));
    expect(screen.getByTestId('frame-a').scrollTop).toBe(300);
  });

  it('publishes the frame height for sticky side columns', () => {
    renderApp();
    const frame = screen.getByTestId('frame-a');
    expect(frame.style.getPropertyValue('--jobs-scroller-h')).toMatch(/px$/);
  });

  it('remembers a query-only entry even when it never emits a scroll event', () => {
    renderApp();
    scrollFrame('a', 300);
    act(() => navigate('/a?dialog=job'));
    expect(screen.getByTestId('frame-a').scrollTop).toBe(300);
    act(() => navigate('/b'));
    act(() => navigate(-1));
    expect(screen.getByTestId('frame-a').scrollTop).toBe(300);
  });

  it('restores zero when returning to a query entry at the top', () => {
    renderApp();
    scrollFrame('a', 0);
    act(() => navigate('/a?q=go'));
    scrollFrame('a', 300);
    act(() => navigate(-1));
    expect(screen.getByTestId('frame-a').scrollTop).toBe(0);
  });

  it('starts a replacement page at the top', () => {
    renderApp();
    scrollFrame('a', 300);
    act(() => navigate('/b', { replace: true }));
    expect(screen.getByTestId('frame-b').scrollTop).toBe(0);
  });

  it('cancels a pending restore when a new query entry is opened', () => {
    vi.useFakeTimers();
    renderApp();
    scrollFrame('a', 640);
    act(() => navigate('/a?q=go'));
    const frame = screen.getByTestId('frame-a');
    let top = 0;
    let available = 100;
    Object.defineProperty(frame, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(value, available);
      },
    });
    act(() => navigate(-1));
    expect(top).toBe(100);
    act(() => navigate('/a?q=java'));
    available = 1000;
    act(() => vi.advanceTimersByTime(100));
    expect(top).toBe(100);
  });
});
