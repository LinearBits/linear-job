// @vitest-environment happy-dom
import { useId, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobsOverlayProvider } from '@jobs/design/components/JobsOverlayContext';
import { PipelineDialog, PipelineDialogCancel } from './PipelineDialog';

describe('PipelineDialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('pins footer controls outside the scroll body and submits linked forms', () => {
    const onSubmit = vi.fn();
    function Demo() {
      const formId = useId();
      const [value, setValue] = useState('Staff Engineer');
      return (
        <JobsOverlayProvider hue="amber">
          <PipelineDialog
            title="Edit application"
            onClose={vi.fn()}
            shortcutHint={<span>Meta+Enter</span>}
            footer={
              <>
                <PipelineDialogCancel />
                <button tabIndex={0} type="submit" form={formId}>
                  Save changes
                </button>
              </>
            }
          >
            <form
              id={formId}
              onSubmit={(event) => {
                event.preventDefault();
                onSubmit(value);
              }}
            >
              <label>
                Role
                <input value={value} onChange={(e) => setValue(e.target.value)} />
              </label>
            </form>
          </PipelineDialog>
        </JobsOverlayProvider>
      );
    }

    render(<Demo />);
    const footer = document.querySelector('[data-slot="dialog-footer"]');
    const body = document.querySelector('.jobs-dialog-body');
    expect(footer).toBeTruthy();
    expect(body).toBeTruthy();
    expect(body!.contains(footer)).toBe(false);
    expect(screen.getByText('Meta+Enter')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(onSubmit).toHaveBeenCalledWith('Staff Engineer');
  });

  it('forwards alertdialog role and size overrides', () => {
    render(
      <PipelineDialog title="Confirm switch?" role="alertdialog" size="small" onClose={vi.fn()}>
        <p>Unsaved edits exist.</p>
      </PipelineDialog>,
    );
    expect(screen.getByRole('alertdialog', { name: 'Confirm switch?' })).toBeTruthy();
  });
});
