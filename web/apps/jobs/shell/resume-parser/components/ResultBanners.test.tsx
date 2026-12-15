// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalysisFailedBanner } from './ResultBanners';

afterEach(cleanup);

describe('AnalysisFailedBanner', () => {
  it('takes focus on Try again when the failed retry left focus on the page body', () => {
    const onRetry = vi.fn();
    render(<AnalysisFailedBanner error="The model stopped." onRetry={onRetry} />);

    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(document.activeElement).toBe(retry);
    expect(screen.getByRole('alert').textContent).toContain('Could not update this result.');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('leaves focus on the control the viewer moved to', () => {
    render(<button type="button">Rules</button>);
    const rules = screen.getByRole('button', { name: 'Rules' });
    rules.focus();
    render(<AnalysisFailedBanner error="The model stopped." onRetry={vi.fn()} />);

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(document.activeElement).toBe(rules);
  });
});
