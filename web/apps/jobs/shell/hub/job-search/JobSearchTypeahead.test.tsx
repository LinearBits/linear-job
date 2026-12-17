/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { suggestMock } = vi.hoisted(() => ({ suggestMock: vi.fn() }));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({ suggestJobSearch: suggestMock }));

import { JobSearchTypeahead } from './JobSearchTypeahead';

afterEach(cleanup);

function Box() {
  const [value, setValue] = useState('');
  return <JobSearchTypeahead value={value} onChange={setValue} onPick={vi.fn()} />;
}

async function typeAndWait(text: string) {
  const input = screen.getByRole('combobox', { name: 'Search tech jobs' });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  await screen.findByRole('listbox', { name: 'Search suggestions' });
  return input;
}

describe('JobSearchTypeahead', () => {
  it('clears a focused search on Escape, then blurs without dismissing the parent', async () => {
    suggestMock.mockResolvedValue([{ kind: 'title', label: 'Rust engineer' }]);
    const parent = vi.fn();
    render(
      <div onKeyDown={parent}>
        <Box />
      </div>,
    );
    const input = await typeAndWait('rust');
    input.focus();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    parent.mockClear();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect((input as HTMLInputElement).value).toBe('');
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.activeElement).not.toBe(input);
    expect(parent).not.toHaveBeenCalled();
  });

  it('puts the list away when focus leaves the box', async () => {
    suggestMock.mockResolvedValue([{ kind: 'title', label: 'Rust engineer' }]);
    render(<Box />);
    const input = await typeAndWait('rust');

    fireEvent.blur(input);
    expect(screen.queryByRole('listbox', { name: 'Search suggestions' })).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on Enter with nothing highlighted, and says the results already match', async () => {
    suggestMock.mockResolvedValue([]);
    render(<Box />);
    const input = await typeAndWait('zig');

    expect(
      screen.getByText('No suggestions for “zig” — the results already match it.'),
    ).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.queryByRole('listbox', { name: 'Search suggestions' })).toBeNull();
  });
});
