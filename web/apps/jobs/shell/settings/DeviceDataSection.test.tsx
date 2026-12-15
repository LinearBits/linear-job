/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const clearJobsDeviceData = vi.fn();
vi.mock('@jobs/shell/guestPersistence/clearJobsDeviceData', () => ({
  clearJobsDeviceData: () => clearJobsDeviceData(),
}));

import { DeviceDataSection } from './DeviceDataSection';

describe('Clear Jobs data on this device', () => {
  const confirm = vi.fn();

  beforeEach(() => {
    clearJobsDeviceData.mockReset().mockResolvedValue({ filesCleared: true });
    confirm.mockReset().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears after the member confirms', async () => {
    render(<DeviceDataSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Clear Jobs data on this device' }));

    expect(await screen.findByText('Jobs data on this device is cleared.')).toBeTruthy();
    expect(confirm).toHaveBeenCalledOnce();
    expect(clearJobsDeviceData).toHaveBeenCalledOnce();
  });

  it('keeps everything when the member backs out', () => {
    confirm.mockReturnValue(false);
    render(<DeviceDataSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Clear Jobs data on this device' }));

    expect(clearJobsDeviceData).not.toHaveBeenCalled();
  });

  it('says when another tab still holds the résumé files', async () => {
    clearJobsDeviceData.mockResolvedValue({ filesCleared: false });
    render(<DeviceDataSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Clear Jobs data on this device' }));

    expect(await screen.findByText(/another open Jobs tab; close it and clear again/)).toBeTruthy();
  });
});
