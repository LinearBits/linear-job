/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useInWritingKit, WritingKitToolbar, WritingKitToolbarProvider } from './WritingKitToolbar';

function View() {
  const inKit = useInWritingKit();
  return (
    <WritingKitToolbar
      fallback={
        <button tabIndex={0} type="button">
          Inline action
        </button>
      }
    >
      <button tabIndex={0} type="button">
        {inKit ? 'Lifted action' : 'Never'}
      </button>
    </WritingKitToolbar>
  );
}

function Hub() {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <header data-testid="command-row">
        <div ref={setSlot} />
      </header>
      <main data-testid="body">
        <WritingKitToolbarProvider value={slot}>
          <View />
        </WritingKitToolbarProvider>
      </main>
    </>
  );
}

describe('WritingKitToolbar', () => {
  it('lifts a view’s controls into the hub’s command row', () => {
    render(<Hub />);
    const lifted = screen.getByRole('button', { name: 'Lifted action' });
    expect(screen.getByTestId('command-row').contains(lifted)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Inline action' })).toBeNull();
  });

  it('renders the fallback in place outside the hub', () => {
    render(<View />);
    expect(screen.getByRole('button', { name: 'Inline action' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lifted action' })).toBeNull();
  });
});
