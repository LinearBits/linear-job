/** @vitest-environment happy-dom */
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StateComplianceDrawer } from './StateComplianceDrawer';

describe('StateComplianceDrawer', () => {
  it('renders state compliance details and triggers callbacks', () => {
    const onSelectHomeState = vi.fn();
    const onOpenExport = vi.fn();
    const onClose = vi.fn();

    render(
      <StateComplianceDrawer
        stateCode="IL"
        isHomeState={false}
        onSelectHomeState={onSelectHomeState}
        onOpenExport={onOpenExport}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('dialog', { name: /Illinois/ })).toBeTruthy();
    expect(
      screen.getAllByText('Illinois Department of Employment Security (IDES)').length,
    ).toBeGreaterThan(0);

    // Set as my state
    const setHomeBtn = screen.getByRole('button', { name: /Set as my state/ });
    fireEvent.click(setHomeBtn);
    expect(onSelectHomeState).toHaveBeenCalledWith('IL');

    // Export record
    const exportBtn = screen.getByRole('button', { name: /Export Illinois record/ });
    fireEvent.click(exportBtn);
    expect(onOpenExport).toHaveBeenCalledWith('IL');

    // Close drawer
    const closeBtn = screen.getByRole('button', { name: 'Close drawer' });
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalled();
  });

  it('indicates active home state', () => {
    render(
      <StateComplianceDrawer
        stateCode="CA"
        isHomeState={true}
        onSelectHomeState={vi.fn()}
        onOpenExport={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/Your state/)).toBeTruthy();
    expect(
      screen.getAllByText('California Employment Development Department (EDD)').length,
    ).toBeGreaterThan(0);
  });
});
