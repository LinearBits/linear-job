// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BriefcaseIcon } from 'lucide-react';
import { JobsOverlayProvider } from '@jobs/design/components/JobsOverlayContext';
import { JobsRecordNav } from '@jobs/design/components/JobsRecordNav';
import { JobsDialog, JobsDialogCancel } from './JobsDialog';
import { JobsSheet, JobsSheetCancel } from './JobsSheet';

afterEach(cleanup);

describe('JobsDialog', () => {
  it('propagates workspace hue and density across the portal and renders inline discard bar', async () => {
    const onClose = vi.fn();
    render(
      <JobsOverlayProvider hue="amber" density="compact" uiDensity="compact">
        <JobsDialog
          title="Log activity"
          subtitle="Work search record"
          icon={BriefcaseIcon}
          dirty
          discardBody="Discard this draft?"
          loading
          onClose={onClose}
          footer={<JobsDialogCancel />}
        >
          <p>Form fields</p>
        </JobsDialog>
      </JobsOverlayProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Log activity' });
    expect(dialog.querySelector('[data-hue="amber"]')).toBeTruthy();
    expect(dialog.querySelector('[data-density="compact"]')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Loading dialog' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByText('Discard this draft?')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByText('Discard this draft?')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: /discard/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});

describe('JobsSheet', () => {
  it('renders expandable side sheet with hue propagation, loading bar, and template rail', () => {
    const onClose = vi.fn();
    render(
      <JobsOverlayProvider hue="sky" density="spacious" uiDensity="comfortable">
        <JobsSheet
          title="Application detail"
          subtitle="Acme Corp · Remote"
          loading
          sideRail={<div>Saved templates</div>}
          sideRailCount={2}
          onClose={onClose}
          footer={<JobsSheetCancel />}
        >
          <p>Sheet content</p>
        </JobsSheet>
      </JobsOverlayProvider>,
    );

    const sheet = screen.getByRole('dialog', { name: 'Application detail' });
    expect(sheet.getAttribute('data-hue')).toBe('sky');
    expect(sheet.getAttribute('data-density')).toBe('spacious');
    expect(screen.getByRole('progressbar', { name: 'Loading panel' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /templates/i }));
    expect(screen.getByText('Saved templates')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('JobsRecordNav', () => {
  it('steps prev/next via buttons and Alt+Arrow shortcuts', () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    render(<JobsRecordNav currentIndex={1} total={4} onPrev={onPrev} onNext={onNext} />);
    expect(screen.getByText('2 / 4')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Previous record' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next record' }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
    expect(onPrev).toHaveBeenCalledTimes(2);
    expect(onNext).toHaveBeenCalledTimes(2);
  });
});
