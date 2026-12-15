/**
 * @vitest-environment happy-dom
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { revealInRow, scrollRowEdges } from './scrollRow';

function row(scrollWidth: number, clientWidth: number, scrollLeft: number): HTMLElement {
  return { scrollWidth, clientWidth, scrollLeft } as unknown as HTMLElement;
}

function box(left: number, width: number): DOMRect {
  return { left, right: left + width, width } as DOMRect;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('scroll row edges', () => {
  it('names the ends that hide content', () => {
    expect(scrollRowEdges(row(300, 300, 0))).toBe('');
    expect(scrollRowEdges(row(600, 300, 0))).toBe('end');
    expect(scrollRowEdges(row(600, 300, 150))).toBe('start end');
    expect(scrollRowEdges(row(600, 300, 300))).toBe('start');
  });

  it('scrolls an item clear of the faded edge, sideways only', () => {
    const el = {
      scrollWidth: 600,
      clientWidth: 300,
      scrollLeft: 0,
      getBoundingClientRect: () => box(0, 300),
    } as unknown as HTMLElement;
    // Past the right edge: brought in with a 24px margin.
    revealInRow(el, { getBoundingClientRect: () => box(320, 80) } as unknown as HTMLElement);
    expect(el.scrollLeft).toBe(124);
    // Already in view: untouched.
    revealInRow(el, { getBoundingClientRect: () => box(100, 80) } as unknown as HTMLElement);
    expect(el.scrollLeft).toBe(124);
    // Behind the left edge: brought back.
    revealInRow(el, { getBoundingClientRect: () => box(-40, 80) } as unknown as HTMLElement);
    expect(el.scrollLeft).toBe(60);
  });
});

describe('useScrollRow on the view switch', () => {
  it('marks an overflowing switch so its hidden edge fades, and leaves a fitting one alone', () => {
    const widths = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    const options = [
      { id: 'a', label: 'Cover letters' },
      { id: 'b', label: 'Templates' },
      { id: 'c', label: 'Application kits' },
    ] as const;
    const { unmount } = render(
      <JobsSegmented label="Views" value="a" options={options} onChange={() => {}} idPrefix="v" />,
    );
    expect(screen.getByRole('tablist', { name: 'Views' }).dataset.scrollEdges).toBe('end');
    unmount();

    widths.mockReturnValue(300);
    render(
      <JobsSegmented label="Views" value="a" options={options} onChange={() => {}} idPrefix="v" />,
    );
    expect(screen.getByRole('tablist', { name: 'Views' }).dataset.scrollEdges).toBeUndefined();
  });
});
