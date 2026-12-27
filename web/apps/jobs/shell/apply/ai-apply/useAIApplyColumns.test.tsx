/** @vitest-environment happy-dom */
import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAIApplyColumns } from './useAIApplyColumns';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Page() {
  const { columns, pageRef } = useAIApplyColumns();
  return <div ref={pageRef}>columns {columns}</div>;
}

it('follows the width the page has, not the window beside its rails', () => {
  let width = 1_100;
  let resized = () => {};
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  render(<Page />);
  expect(screen.getByText('columns 3')).toBeTruthy();
  for (const [next, columns] of [
    [999, 2],
    [719, 1],
    [390, 1],
    [1_000, 3],
  ]) {
    width = next!;
    act(() => resized());
    expect(screen.getByText(`columns ${columns}`)).toBeTruthy();
  }
});
