/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ResumeDialog } from './ResumeWorkspaceUi';

function SwappingDialog() {
  const [mode, setMode] = useState<'upload' | 'paste'>('upload');
  return (
    <>
      <button tabIndex={0} type="button">
        Behind the dialog
      </button>
      <ResumeDialog open onClose={vi.fn()} labelledBy="title">
        <h2 id="title">Add a résumé</h2>
        <button tabIndex={0} type="button">
          Close
        </button>
        {mode === 'upload' ? (
          <button tabIndex={0} type="button" onClick={() => setMode('paste')}>
            Paste text
          </button>
        ) : (
          <button tabIndex={0} type="button">
            Import
          </button>
        )}
      </ResumeDialog>
    </>
  );
}

describe('ResumeDialog', () => {
  it('keeps Tab inside when the focused control unmounts', () => {
    render(<SwappingDialog />);
    const paste = screen.getByRole('button', { name: 'Paste text' });
    paste.focus();
    fireEvent.click(paste);
    // The clicked button is gone; the browser parks focus on <body>.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);

    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));

    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Import' }));
  });
});
