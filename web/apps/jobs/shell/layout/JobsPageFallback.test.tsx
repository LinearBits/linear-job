/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { JobsPageFallback } from './JobsPageFallback';

describe('JobsPageFallback', () => {
  afterEach(() => cleanup());

  it('draws the page outline instead of a blank page with a centred "Loading…"', () => {
    const { container } = render(<JobsPageFallback label="Loading settings…" />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-busy')).toBe('true');
    // The label is for screen readers; sighted readers get the page's shape.
    expect(screen.getByText('Loading settings…').className).toContain('sr-only');
    expect(container.querySelector('.jobs-page-skeleton__hero')).toBeTruthy();
    expect(container.querySelectorAll('.jobs-page-skeleton__card')).toHaveLength(3);
  });
});
