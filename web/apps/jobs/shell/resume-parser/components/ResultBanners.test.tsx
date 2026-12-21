// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewNotices } from './ResultBanners';

afterEach(cleanup);

describe('ReviewNotices', () => {
  it('lists what needs a look and opens the editor', () => {
    const onReview = vi.fn();
    render(
      <ReviewNotices notices={['Not placed: “Hobbies”']} corrected={false} onReview={onReview} />,
    );
    expect(screen.getByRole('region', { name: 'Details to review' }).textContent).toContain(
      'Hobbies',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review details' }));
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it('says nothing when nothing needs a look', () => {
    const { container } = render(
      <ReviewNotices notices={[]} corrected={false} onReview={vi.fn()} />,
    );
    expect(container.textContent).toBe('');
  });
});
