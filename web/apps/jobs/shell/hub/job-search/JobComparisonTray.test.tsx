/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobComparisonTray } from './JobComparisonTray';

afterEach(cleanup);

function tray(selectedCount: number, onRemove = vi.fn()) {
  render(
    <JobComparisonTray
      bulkError={null}
      bulkSaving={false}
      canSave
      guestSave={false}
      jobs={Array.from({ length: selectedCount }, (_, index) => ({
        id: String(index + 1),
        title: `Role ${index + 1}`,
        companyName: 'Example',
      }))}
      unsavedSelectedCount={0}
      onBulkSave={vi.fn()}
      onClear={vi.fn()}
      onCompare={vi.fn()}
      onRemove={onRemove}
    />,
  );
  return screen.getByRole('region', { name: 'Roles to compare' });
}

describe('JobComparisonTray', () => {
  it('says how many more roles Compare needs', () => {
    const region = tray(1);
    expect(region.textContent).toContain('pick 1 more to compare');
    expect(screen.getByRole('button', { name: 'Compare' })).toHaveProperty('disabled', true);
  });

  it('drops the hint once two roles are picked', () => {
    const region = tray(2);
    expect(region.textContent).not.toContain('pick 1 more');
    expect(screen.getByRole('button', { name: 'Compare' })).toHaveProperty('disabled', false);
  });

  it('identifies a selected role and moves focus to the next removal control', () => {
    const onRemove = vi.fn();
    tray(2, onRemove);
    const first = screen.getByRole('button', { name: 'Remove Role 1 at Example from selection' });
    first.focus();
    fireEvent.click(first);
    expect(onRemove).toHaveBeenCalledWith('1');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Remove Role 2 at Example from selection' }),
    );
  });
});
