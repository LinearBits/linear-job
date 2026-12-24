// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { JobsCommandRow, JobsSegmented } from './JobsCommandRow';

afterEach(cleanup);

describe('JobsCommandRow', () => {
  it('is a flat row: no scene, whatever the route', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/pipeline/inbox']}>
        <JobsCommandRow title="Inbox" hue="amber" />
      </MemoryRouter>,
    );
    expect(container.querySelector('header')?.hasAttribute('data-art')).toBe(false);
    expect(container.querySelector('.jobs-cmd__art')).toBeNull();
  });

  it('keeps the page purpose line on phones, clamped to two lines', () => {
    render(
      <MemoryRouter>
        <JobsCommandRow title="Inbox" subtitle="Everything waiting on you" />
      </MemoryRouter>,
    );
    const subtitle = screen.getByText('Everything waiting on you');
    expect(subtitle.className).toContain('line-clamp-2');
    expect(subtitle.className).not.toMatch(/\bhidden\b/);
  });
});

describe('JobsSegmented', () => {
  const options = [
    { id: 'board', label: 'Board' },
    { id: 'table', label: 'Table', disabled: true },
    { id: 'list', label: 'List' },
  ] as const;
  type View = (typeof options)[number]['id'];

  function Harness({ panels = false, iconOnly = false }: { panels?: boolean; iconOnly?: boolean }) {
    const [value, setValue] = useState<View | null>(null);
    return (
      <JobsSegmented
        label="View"
        value={value}
        options={options}
        onChange={setValue}
        iconOnly={iconOnly}
        {...(panels ? { idPrefix: 'view' } : {})}
      />
    );
  }

  it('is a radio group on the shared toggle group for a small choice', () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'View' });
    expect(group.getAttribute('data-slot')).toBe('toggle-group');
    const [board, , list] = screen.getAllByRole('radio') as HTMLButtonElement[];
    expect(board!.tabIndex).toBe(0);
    board!.focus();
    fireEvent.keyDown(board!, { key: 'ArrowRight' });
    // Past the disabled option.
    expect(document.activeElement).toBe(list);
    expect(list!.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(list!, { key: 'Home' });
    expect(board!.getAttribute('aria-checked')).toBe('true');
  });

  it('is a tab list that names its panels when it shows one of several', () => {
    render(<Harness panels />);
    expect(screen.getByRole('tablist', { name: 'View' })).toBeTruthy();
    const [board] = screen.getAllByRole('tab');
    expect(board!.getAttribute('aria-controls')).toBe('view-panel-board');
    fireEvent.click(board!);
    expect(board!.getAttribute('aria-selected')).toBe('true');
  });

  it('keeps the name when it shows icons alone', () => {
    render(<Harness iconOnly />);
    expect(screen.getByRole('radio', { name: 'List' }).getAttribute('title')).toBe('List');
    expect(screen.queryByText('List')).toBeNull();
  });
});
