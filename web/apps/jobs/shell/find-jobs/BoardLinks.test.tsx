/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardLinks } from './BoardLinks';

const bridge = vi.hoisted(() => ({
  state: { installed: false, connected: false, capabilities: [] as string[] },
  openSidePanel: vi.fn(),
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({ useCompanionBridge: () => bridge }));

const show = (search = { role: 'Nurse', place: 'Leeds' }) =>
  render(
    <MemoryRouter>
      <BoardLinks {...search} />
    </MemoryRouter>,
  );

describe('BoardLinks', () => {
  beforeEach(() => {
    bridge.openSidePanel.mockReset().mockResolvedValue({});
    bridge.state = { installed: true, connected: true, capabilities: ['jobSites'] };
  });

  it('opens the member’s own job sites with this search', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'All my job sites' }));
    expect(bridge.openSidePanel).toHaveBeenCalledWith({
      tab: 'home',
      search: { role: 'Nurse', place: 'Leeds' },
    });
  });

  it('leaves the search in Job Companion alone when nothing is typed here', () => {
    show({ role: '', place: '' });
    fireEvent.click(screen.getByRole('button', { name: 'All my job sites' }));
    expect(bridge.openSidePanel).toHaveBeenCalledWith({ tab: 'home' });
  });

  it('says how to open the panel when Chrome refuses', async () => {
    bridge.openSidePanel.mockRejectedValue(new Error('no gesture'));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'All my job sites' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Alt\+Shift\+K/));
  });

  it('keeps the older Companion’s note and the way to add one', () => {
    bridge.state = { installed: true, connected: true, capabilities: [] };
    const { unmount } = show();
    expect(screen.getByText('Job Companion is on')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    unmount();
    bridge.state = { installed: false, connected: false, capabilities: ['jobSites'] };
    show();
    expect(screen.getByRole('link', { name: 'Add Job Companion to Chrome' })).toBeTruthy();
  });
});
