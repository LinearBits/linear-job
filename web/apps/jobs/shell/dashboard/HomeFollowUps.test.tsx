/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => vi.fn());
vi.mock('@linearbits/shared/ui/toast', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useToast: () => ({ push }),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  actOnFollowUp: vi.fn(),
}));

import { actOnFollowUp, type FollowUpQueueItem } from '@jobs/shell/jobs/data/featuresApi';
import { HomeFollowUps } from './HomeFollowUps';
import type { FollowUpsTile, Tile } from './useJobsHomeData';

const NOW = new Date(2026, 11, 20, 12).getTime();
const DAY = 86_400_000;

function item(over: Partial<FollowUpQueueItem> = {}): FollowUpQueueItem {
  return {
    targetType: 'application',
    applicationId: 'app-1',
    jobTitle: 'Go Engineer',
    company: 'Acme',
    status: 'applied',
    cadenceKind: 'applied_7d',
    priority: 1,
    daysWaiting: 7,
    reason: 'Applied 7 days ago with no reply.',
    suggestedSubject: '',
    suggestedBody: '',
    dueAt: new Date(NOW - 2 * DAY).toISOString(),
    ...over,
  };
}

function renderCard(data: FollowUpsTile, onChanged = vi.fn()) {
  const tile: Tile<FollowUpsTile> = { status: 'ready', data };
  render(
    <MemoryRouter>
      <HomeFollowUps tile={tile} now={NOW} onRetry={vi.fn()} onChanged={onChanged} />
    </MemoryRouter>,
  );
  return onChanged;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(actOnFollowUp).mockResolvedValue({ ok: true, data: { ok: true } });
});
afterEach(cleanup);

describe('HomeFollowUps', () => {
  it('says what is due, why, and how late, and opens the job', () => {
    renderCard({ due: [item()], upcoming: [] });
    const due = within(screen.getByRole('list', { name: 'Follow-ups due' }));
    expect(due.getByText('2d overdue')).toBeTruthy();
    expect(due.getByText('Acme · Applied 7 days ago with no reply.')).toBeTruthy();
    expect(due.getByRole('link', { name: /Go Engineer/ }).getAttribute('href')).toBe(
      '/jobs/pipeline?app=app-1',
    );
    expect(due.getByRole('link', { name: 'Write to Acme' }).getAttribute('href')).toBe(
      '/jobs/pipeline/follow-ups?tab=due',
    );
  });

  it('finishes a follow-up in place and asks for the list again', async () => {
    const onChanged = renderCard({ due: [item()], upcoming: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Mark Go Engineer done' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(actOnFollowUp).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'done', applicationId: 'app-1' }),
    );
    expect(screen.queryByRole('list', { name: 'Follow-ups due' })).toBeNull();
    expect(screen.getByText('No follow-ups due today')).toBeTruthy();
  });

  it('moves on to the next follow-up after one is finished', async () => {
    renderCard({
      due: [item(), item({ applicationId: 'app-2', jobTitle: 'SRE' })],
      upcoming: [],
    });
    const done = screen.getByRole('button', { name: 'Mark Go Engineer done' });
    done.focus();
    fireEvent.click(done);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Mark SRE done' })),
    );
  });

  it('snoozes for three days', async () => {
    const onChanged = renderCard({ due: [item()], upcoming: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Snooze Go Engineer for 3 days' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(actOnFollowUp).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'snooze', snoozeDays: 3 }),
    );
  });

  it('keeps the row when the server refuses', async () => {
    vi.mocked(actOnFollowUp).mockResolvedValue({ ok: false, status: 500, error: 'down' });
    const onChanged = renderCard({ due: [item()], upcoming: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Mark Go Engineer done' }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith('Could not save this follow-up. Try again.', 'bad'),
    );
    expect(screen.getByRole('list', { name: 'Follow-ups due' })).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('offers the posting for a saved job, and lists what comes next without actions', () => {
    renderCard({
      due: [item({ status: 'saved', applyUrl: 'https://careers.acme.com/42' })],
      upcoming: [
        item({
          applicationId: 'app-2',
          jobTitle: 'SRE',
          dueAt: new Date(NOW + 5 * DAY).toISOString(),
        }),
      ],
    });
    expect(
      screen.getByRole('link', { name: 'Open the posting for Go Engineer' }).getAttribute('href'),
    ).toBe('https://careers.acme.com/42');
    const next = within(screen.getByRole('list', { name: 'Coming up' }));
    expect(next.getByText('SRE')).toBeTruthy();
    expect(next.queryByRole('button')).toBeNull();
  });
});
