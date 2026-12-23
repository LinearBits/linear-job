/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import { PlaceholderWarningDialog, usePlaceholderExportGuard } from './PlaceholderWarningDialog';

function mappingWith(summary: string): ResumeMapping {
  return {
    contact: { name: 'Jane Doe', email: '', phone: '', location: '', links: [] },
    summary,
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  };
}

function GuardHarness({ mapping, run }: { mapping: ResumeMapping; run: () => void }) {
  const { guard, dialog } = usePlaceholderExportGuard(mapping);
  return (
    <>
      <button tabIndex={0} type="button" onClick={() => guard(run)}>
        Export
      </button>
      {dialog}
    </>
  );
}

describe('PlaceholderWarningDialog', () => {
  it('renders placeholders and allows confirmation or cancel', () => {
    const onClose = vi.fn();
    const onConfirmExport = vi.fn();

    render(
      <PlaceholderWarningDialog
        open
        placeholders={['[cut X% latency]', '[team size]']}
        onClose={onClose}
        onConfirmExport={onConfirmExport}
      />,
    );

    expect(screen.getByText('Placeholders left to fill')).toBeTruthy();
    expect(screen.getByText('[cut X% latency]')).toBeTruthy();
    expect(screen.getByText('[team size]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Export anyway/i }));
    expect(onConfirmExport).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('names its close button for screen readers', () => {
    const onClose = vi.fn();
    render(
      <PlaceholderWarningDialog
        open
        placeholders={['[team size]']}
        onClose={onClose}
        onConfirmExport={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('runs an export at once when no placeholders remain', () => {
    const run = vi.fn();
    render(<GuardHarness mapping={mappingWith('Shipped [Docs](https://x.dev).')} run={run} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Placeholders left to fill')).toBeNull();
  });

  it('asks before exporting placeholders, and runs only on Export anyway', () => {
    const run = vi.fn();
    render(<GuardHarness mapping={mappingWith('Cut latency by [X%].')} run={run} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(run).not.toHaveBeenCalled();
    expect(screen.getByText('[X%]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Export anyway/i }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Placeholders left to fill')).toBeNull();
  });
});
