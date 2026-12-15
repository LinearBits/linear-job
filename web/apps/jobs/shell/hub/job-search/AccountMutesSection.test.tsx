/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const listJobMutes = vi.fn();
const deleteJobMute = vi.fn();
vi.mock('@jobs/shell/jobs/data/featuresApi', () => ({
  listJobMutes: (...args: unknown[]) => listJobMutes(...args),
  deleteJobMute: (...args: unknown[]) => deleteJobMute(...args),
}));

import { AccountMutesSection } from './AccountMutesSection';

describe('AccountMutesSection', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('says when the mutes failed to load instead of "None", and retries', async () => {
    listJobMutes.mockResolvedValueOnce(null).mockResolvedValueOnce([]);
    render(<AccountMutesSection />);
    expect(await screen.findByText('Could not load your muted roles and companies.')).toBeTruthy();
    expect(screen.queryByText(/^None\./)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/^None\./)).toBeTruthy();
  });

  it('lists account mutes and unmutes one, then reloads results', async () => {
    listJobMutes.mockResolvedValue([
      { id: 'm1', kind: 'job', targetValue: 'Data Engineer · Acme', createdAt: '' },
      { id: 'm2', kind: 'company', targetValue: 'Globex', createdAt: '' },
    ]);
    deleteJobMute.mockResolvedValue({ ok: true, data: { deleted: true } });
    const onChanged = vi.fn();
    render(<AccountMutesSection onChanged={onChanged} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Unmute Globex' }));
    await waitFor(() => expect(deleteJobMute).toHaveBeenCalledWith('m2'));
    await waitFor(() => expect(screen.queryByText('Globex')).toBeNull());
    expect(screen.getByText('Data Engineer · Acme')).toBeTruthy();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('says how to mute when nothing is muted, and reports a failed unmute', async () => {
    listJobMutes.mockResolvedValueOnce([]);
    render(<AccountMutesSection />);
    expect(await screen.findByText(/None\./)).toBeTruthy();
    cleanup();

    listJobMutes.mockResolvedValueOnce([{ id: 'm3', kind: 'job', createdAt: '' }]);
    deleteJobMute.mockResolvedValue({ ok: false, status: 500, error: 'x' });
    render(<AccountMutesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Unmute A role' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('A role')).toBeTruthy();
  });
});
