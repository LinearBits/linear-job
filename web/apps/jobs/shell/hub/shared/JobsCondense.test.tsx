/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FoldedStatPills, MenuItem, MoreMenu } from './JobsCondense';
import { DownloadIcon } from 'lucide-react';

afterEach(cleanup);

const stats = (onClick = vi.fn()) => [
  { id: 'a', label: 'Saved', value: 1 },
  { id: 'b', label: 'Applied', value: 2 },
  { id: 'c', label: 'Interviewing', value: 3, onClick },
  { id: 'd', label: 'Needs you', value: 4, alert: true },
];

describe('FoldedStatPills', () => {
  it('shows `max` pills, never folds an alert, and lists the rest behind +N', () => {
    const onClick = vi.fn();
    render(
      <MemoryRouter>
        <FoldedStatPills label="Tracker stats" items={stats(onClick)} max={2} />
      </MemoryRouter>,
    );
    const group = screen.getAllByRole('group', { name: 'Tracker stats' })[0]!;
    expect(within(group).getByText('Saved')).toBeTruthy();
    expect(within(group).getByText('Needs you')).toBeTruthy();
    expect(within(group).queryByText('Applied')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '2 more: Tracker stats' }));
    const panel = screen.getByRole('dialog');
    expect(within(panel).getByText('Applied')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: /Interviewing/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('adds no +N pill when everything fits', () => {
    render(
      <MemoryRouter>
        <FoldedStatPills label="Tracker stats" items={stats()} max={4} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: /more: Tracker stats/ })).toBeNull();
  });
});

describe('MoreMenu', () => {
  it('keeps its label as the name of an icon-only trigger and runs an item', () => {
    const onExport = vi.fn();
    render(
      <MemoryRouter>
        <MoreMenu label="Job actions" iconOnly>
          {(close) => (
            <MenuItem icon={DownloadIcon} label="Export" close={close} onClick={onExport} />
          )}
        </MoreMenu>
      </MemoryRouter>,
    );
    const trigger = screen.getByRole('button', { name: 'Job actions' });
    expect(trigger.closest('.jobs-more--icon')).not.toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });
});
