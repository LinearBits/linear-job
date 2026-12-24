/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

const clearJobsDeviceData = vi.fn();
vi.mock('@jobs/shell/guestPersistence/clearJobsDeviceData', () => ({
  clearJobsDeviceData: () => clearJobsDeviceData(),
}));

import { DeviceDataSection } from './DeviceDataSection';

describe('Clear Jobs data on this device', () => {
  function openConfirmation() {
    fireEvent.click(screen.getByRole('button', { name: 'Clear Jobs data on this device' }));
    return within(screen.getByRole('alertdialog', { name: 'Clear Jobs data on this device?' }));
  }

  function confirmByTyping() {
    const dialog = openConfirmation();
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'clear device data' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Clear device data' }));
  }

  beforeEach(() => {
    clearJobsDeviceData.mockReset().mockResolvedValue({ filesCleared: true });
  });

  it('clears once the member has typed the words', async () => {
    render(<DeviceDataSection />);

    const dialog = openConfirmation();
    const confirm = dialog.getByRole<HTMLButtonElement>('button', { name: 'Clear device data' });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'clear' } });
    fireEvent.click(confirm);
    expect(clearJobsDeviceData).not.toHaveBeenCalled();

    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Clear device data' } });
    fireEvent.click(confirm);

    expect(await screen.findByText('Jobs data on this device is cleared.')).toBeTruthy();
    expect(clearJobsDeviceData).toHaveBeenCalledOnce();
  });

  it('keeps everything when the member backs out', () => {
    render(<DeviceDataSection />);

    fireEvent.click(openConfirmation().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(clearJobsDeviceData).not.toHaveBeenCalled();
  });

  it('says when another tab still holds the résumé files', async () => {
    clearJobsDeviceData.mockResolvedValue({ filesCleared: false });
    render(<DeviceDataSection />);

    confirmByTyping();

    expect(await screen.findByText(/another open Jobs tab. Close it and clear again/)).toBeTruthy();
  });
});
