/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TemplateFieldGuide } from './TemplateFieldGuide';

function Sample() {
  const [draft, setDraft] = useState('I built [[project]] for [[project]] at {{company}}.');
  return (
    <>
      <textarea
        aria-label="Draft"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <TemplateFieldGuide value={draft} onChange={setDraft} />
    </>
  );
}

describe('TemplateFieldGuide', () => {
  it('fills each unique detail and unlocks a completed sample', () => {
    render(<Sample />);
    expect(screen.getByText('2 details left')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'project' }), {
      target: { value: 'Search tool' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add detail' }));
    expect((screen.getByRole('textbox', { name: 'Draft' }) as HTMLTextAreaElement).value).toBe(
      'I built Search tool for Search tool at {{company}}.',
    );
    expect(screen.getByText('1 detail left')).toBeTruthy();
    // Focus moves on to the next detail instead of falling back to the page.
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'company' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'company' }), {
      target: { value: 'Acme' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add detail' }));
    expect((screen.getByRole('textbox', { name: 'Draft' }) as HTMLTextAreaElement).value).toBe(
      'I built Search tool for Search tool at Acme.',
    );
    expect(screen.queryByText('Complete your sample')).toBeNull();
  });

  it('clears a typed detail when the draft moves to another field', () => {
    render(<Sample />);
    expect(document.activeElement).not.toBe(screen.getByRole('textbox', { name: 'project' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'project' }), {
      target: { value: 'Old detail' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Draft' }), {
      target: { value: 'I worked at {{company}}.' },
    });
    expect((screen.getByRole('textbox', { name: 'company' }) as HTMLInputElement).value).toBe('');
  });
});
