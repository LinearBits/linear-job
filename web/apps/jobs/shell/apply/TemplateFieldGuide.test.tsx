/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TemplateFieldGuide } from './TemplateFieldGuide';

function Sample({ start, known }: { start: string; known?: Record<string, string> }) {
  const [draft, setDraft] = useState(start);
  return (
    <>
      <textarea
        aria-label="Draft"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <TemplateFieldGuide value={draft} onChange={setDraft} {...(known ? { known } : {})} />
    </>
  );
}

const draft = () => (screen.getByLabelText('Draft') as HTMLTextAreaElement).value;
const field = (name: RegExp) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const type = (name: RegExp, value: string) => fireEvent.change(field(name), { target: { value } });

afterEach(cleanup);

describe('TemplateFieldGuide', () => {
  it('shows every gap at once and fills the text while you type', () => {
    render(<Sample start="I built [[project]] for [[project]] at {{company}}." />);
    expect(screen.getByText('2 of 2 left')).toBeTruthy();
    type(/project/i, 'Search tool');
    expect(draft()).toBe('I built Search tool for Search tool at {{company}}.');
    expect(screen.getByText('1 of 2 left')).toBeTruthy();
    type(/company/i, 'Acme');
    expect(draft()).toBe('I built Search tool for Search tool at Acme.');
    expect(screen.getByText('All filled in')).toBeTruthy();

    // The fields stay, so an answer can be changed after the text looks finished.
    type(/project/i, 'Search page');
    expect(draft()).toBe('I built Search page for Search page at Acme.');
    type(/project/i, '');
    expect(draft()).toBe('I built [[project]] for [[project]] at Acme.');
  });

  it('keeps words changed by hand and asks only for the gaps still there', () => {
    render(<Sample start="I built [[project]] at {{company}}." />);
    type(/project/i, 'a search tool');
    fireEvent.change(screen.getByLabelText('Draft'), {
      target: { value: 'I designed a search tool at {{company}}. It is live.' },
    });
    expect(screen.queryByRole('textbox', { name: /project/i })).toBeNull();
    type(/company/i, 'Acme');
    expect(draft()).toBe('I designed a search tool at Acme. It is live.');
  });

  it('fills the [Placeholder] form an AI draft leaves behind', () => {
    render(<Sample start="Dear [Hiring Manager], see [my site](https://example.com) and [1]." />);
    type(/Hiring Manager/, 'Dana');
    expect(draft()).toBe('Dear Dana, see [my site](https://example.com) and [1].');
    type(/Hiring Manager/, '');
    expect(draft()).toBe('Dear [Hiring Manager], see [my site](https://example.com) and [1].');
  });

  it('offers what the screen knows, and writes it only on a click', () => {
    render(<Sample start="I want to join {{company}}." known={{ company: 'Northwind' }} />);
    expect(draft()).toBe('I want to join {{company}}.');
    fireEvent.click(screen.getByRole('button', { name: 'Northwind' }));
    expect(draft()).toBe('I want to join Northwind.');
  });

  it('stays away from finished text', () => {
    render(<Sample start="I led the move to weekly releases." />);
    expect(screen.queryByText('Fill in the details')).toBeNull();
  });
});
