/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ listInterviewEvents: vi.fn(), updateInterviewEvent: vi.fn() }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => api);
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));

import { InterviewCalendar, monthGrid } from './InterviewCalendar';

const now = new Date(2026, 10, 15, 9, 0);

function event(id: string, startsAt: Date | null, status = 'scheduled') {
  return {
    id,
    threadId: 't',
    status,
    title: `Interview ${id}`,
    counterpart: 'hr@acme.test',
    summary: '',
    confidence: 90,
    ...(startsAt ? { startsAt: startsAt.toISOString() } : {}),
    location: 'Zoom',
    actionUrl: 'https://zoom.example.com/j/1',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

describe('InterviewCalendar', () => {
  afterEach(() => cleanup());

  it('lays out six weeks starting on Sunday', () => {
    const days = monthGrid(now);
    expect(days).toHaveLength(42);
    expect(days[0]!.getDay()).toBe(0);
    expect(days.some((d) => d.getMonth() === 10 && d.getDate() === 30)).toBe(true);
  });

  it('marks days with interviews and lists a picked day', async () => {
    api.listInterviewEvents.mockResolvedValue([
      event('a', new Date(2026, 10, 18, 14, 0)),
      event('b', new Date(2026, 10, 18, 10, 30)),
      event('c', null, 'action_required'),
      event('d', new Date(2026, 10, 18, 16, 0), 'dismissed'),
    ]);
    render(<InterviewCalendar now={now} />);
    expect(screen.getByText('November 2026')).toBeTruthy();
    const day = await screen.findByRole('gridcell', { name: 'Nov 18, 2 interviews' });
    expect(screen.queryByText('Interview a')).toBeNull();
    fireEvent.click(day);
    const items = within(screen.getByRole('list', { name: 'Interviews that day' })).getAllByRole(
      'listitem',
    );
    expect(items.map((li) => li.textContent?.includes('Interview b'))).toEqual([true, false]);
    expect(
      screen.getByRole('link', { name: 'Open Interview b (new tab)' }).getAttribute('href'),
    ).toBe('https://zoom.example.com/j/1');
    expect(screen.getByText(/^Times in /)).toBeTruthy();
  });

  it('moves focus with the arrow keys, into the next month when needed', async () => {
    api.listInterviewEvents.mockResolvedValue([]);
    render(<InterviewCalendar now={now} />);
    const today = await screen.findByRole('gridcell', { name: 'Nov 15' });
    expect(today.getAttribute('tabindex')).toBe('0');
    expect(screen.getAllByRole('row')).toHaveLength(7);
    today.focus();
    fireEvent.keyDown(today, { key: 'ArrowRight' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Nov 16');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Nov 30');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(screen.getByText('December 2026')).toBeTruthy();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Dec 7');
  });

  it('moves between months and back to today', async () => {
    api.listInterviewEvents.mockResolvedValue([]);
    render(<InterviewCalendar now={now} />);
    expect(await screen.findByText('Interviews with a confirmed time show up here.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByText('December 2026')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByText('November 2026')).toBeTruthy();
    expect(screen.getByText('No interviews that day.')).toBeTruthy();
  });

  it('names the weekdays and refuses a non-web link', async () => {
    api.listInterviewEvents.mockResolvedValue([
      { ...event('x', new Date(2026, 10, 18, 9, 0)), actionUrl: 'javascript:alert(1)' },
    ]);
    render(<InterviewCalendar now={now} />);
    expect(screen.getAllByRole('columnheader')[0]!.getAttribute('aria-label')).toMatch(/sun/i);
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Nov 18, 1 interview' }));
    expect(screen.getByText('Interview x')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^Open/ })).toBeNull();
  });
});
