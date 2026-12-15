/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PaginationControls } from './PaginationControls';

describe('PaginationControls', () => {
  it('routes first, previous, next, and last controls to the correct page', () => {
    const onPageChange = vi.fn();
    render(
      <PaginationControls
        page={2}
        pageCount={4}
        itemCount={22}
        label="resume library"
        onPageChange={onPageChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'First resume library page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous resume library page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next resume library page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Last resume library page' }));

    expect(onPageChange.mock.calls.map(([page]) => page)).toEqual([1, 1, 3, 4]);
  });

  it('disables controls at the matching boundary', () => {
    const view = render(
      <PaginationControls
        page={1}
        pageCount={2}
        itemCount={7}
        label="resume library"
        onPageChange={() => {}}
      />,
    );

    expect(
      (screen.getByRole('button', { name: 'First resume library page' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Next resume library page' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    view.rerender(
      <PaginationControls
        page={2}
        pageCount={2}
        itemCount={7}
        label="resume library"
        onPageChange={() => {}}
      />,
    );
    expect(
      (screen.getByRole('button', { name: 'Next resume library page' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
