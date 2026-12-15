/**
 * @vitest-environment happy-dom
 */
import { createRef } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from './data/resumesApi';
import { ResumeOutline } from './ResumeOutline';

const mapping: ResumeMapping = {
  contact: { name: 'Dev', email: 'dev@example.com', phone: '', location: '', links: [] },
  summary: 'Backend engineer who ships reliable payment systems for growing teams every quarter.',
  skills: ['Go', 'SQL', 'Kafka', 'Redis', 'AWS'].map((name) => ({
    name,
    category: '',
    tags: [],
    weight: 1,
  })),
  experience: [
    {
      company: 'Acme',
      role: 'Engineer',
      start: '2020',
      end: 'Present',
      bullets: [
        { text: 'Built the ledger.', tags: [] },
        { text: 'Cut latency by 40%.', tags: [] },
      ],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
  presentation: {
    sectionOrder: ['experience', 'summary', 'skills'],
    hiddenSections: ['skills'],
  },
};

function renderOutline(props: Partial<Parameters<typeof ResumeOutline>[0]> = {}) {
  const handlers = {
    onSelect: vi.fn(),
    onMove: vi.fn(),
    onCopy: vi.fn(),
    onShowAll: vi.fn(),
    onNextFix: vi.fn(),
    onToggleHidden: vi.fn(),
  };
  render(
    <ResumeOutline
      rail
      formRef={createRef<HTMLElement>()}
      mapping={mapping}
      coachFixes={2}
      onOpenCoach={vi.fn()}
      {...handlers}
      {...props}
    />,
  );
  return { nav: screen.getByRole('navigation', { name: 'Résumé sections' }), ...handlers };
}

describe('ResumeOutline as the studio rail', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays a slim strip until hovered, then opens with labels', () => {
    const { nav } = renderOutline();
    expect(nav.hasAttribute('data-expanded')).toBe(false);

    fireEvent.mouseEnter(nav);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(nav.hasAttribute('data-expanded')).toBe(true);

    fireEvent.mouseLeave(nav);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(nav.hasAttribute('data-expanded')).toBe(false);
  });

  it('pins open and remembers it', () => {
    const { nav } = renderOutline();
    fireEvent.click(within(nav).getByRole('button', { name: 'Pin the outline open' }));
    expect(nav.hasAttribute('data-pinned')).toBe(true);
    expect(nav.hasAttribute('data-expanded')).toBe(true);
    expect(window.localStorage.getItem('jobs.resume.outline.pinned.v1')).toBe('1');
  });

  it('lists rows in the page’s own order with what each holds', () => {
    const { nav } = renderOutline();
    const rows = Array.from(nav.querySelectorAll('[data-outline-id]')).map((button) =>
      button.getAttribute('data-outline-id'),
    );
    expect(rows.slice(0, 4)).toEqual(['contact', 'experience', 'summary', 'skills']);
    expect(
      within(nav).getByRole('button', { name: /^Experience\b.*1 role, 2 bullets/ }),
    ).toBeTruthy();
  });

  it('walks rows with the arrow keys and moves a section with ⌥↑/⌥↓', () => {
    const { nav, onMove } = renderOutline();
    const experience = within(nav).getByRole('button', { name: /^Experience\b.*complete/ });
    experience.focus();
    fireEvent.keyDown(experience, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('data-outline-id')).toBe('summary');

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp', altKey: true });
    expect(onMove).toHaveBeenCalledWith('summary', -1);
    expect(within(nav).getByRole('status').textContent).toBe('Summary moved up');

    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement?.getAttribute('data-outline-id')).toBe('more');
  });

  it('moves, copies, unhides and steps through fixes from the open rail', () => {
    const { nav, onMove, onCopy, onShowAll, onNextFix } = renderOutline();
    fireEvent.click(within(nav).getByRole('button', { name: 'Move Summary down on the page' }));
    expect(onMove).toHaveBeenCalledWith('summary', 1);
    fireEvent.click(within(nav).getByRole('button', { name: 'Copy Experience as plain text' }));
    expect(onCopy).toHaveBeenCalledWith('experience');
    fireEvent.click(within(nav).getByRole('button', { name: /Show 1 hidden/ }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
    fireEvent.click(within(nav).getByRole('button', { name: /Next fix/ }));
    expect(onNextFix).toHaveBeenCalledTimes(1);
  });

  it('offers no move for a hidden section, and no copy for an empty one', () => {
    const { nav } = renderOutline();
    expect(within(nav).queryByRole('button', { name: 'Move Skills up on the page' })).toBeNull();
    expect(within(nav).queryByRole('button', { name: 'Copy Projects as plain text' })).toBeNull();
  });
});
