/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeclinedPanel } from './DeclinedPanel';

function declined(id: number, title: string) {
  return {
    id,
    jobId: `job-${id}`,
    decision: 'declined',
    createdAt: '2026-07-01T00:00:00Z',
    title,
    location: 'Chicago',
    remote: false,
    department: 'Engineering',
    applyUrl: `https://example.com/jobs/${id}`,
    jobStatus: 'active',
    companyName: 'Acme',
    companySlug: 'acme',
    companyLogoUrl: '',
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('DeclinedPanel pagination', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps previous and next synchronized with API offsets', async () => {
    fetchMock.mockImplementation(async (input) => {
      const offset = Number(
        new URL(String(input), 'http://localhost').searchParams.get('offset') ?? 0,
      );
      return jsonResponse({
        declined: [declined(offset + 1, `Declined page ${offset / 30 + 1}`)],
        total: 61,
      });
    });

    render(<DeclinedPanel />);
    await screen.findByText('Declined page 1');

    fireEvent.click(screen.getByRole('button', { name: 'Next declined jobs page' }));
    await screen.findByText('Declined page 2');

    fireEvent.click(screen.getByRole('button', { name: 'Previous declined jobs page' }));
    await screen.findByText('Declined page 1');

    fireEvent.click(screen.getByRole('button', { name: 'Next declined jobs page' }));
    await screen.findByText('Declined page 2');
    fireEvent.click(screen.getByRole('button', { name: 'Next declined jobs page' }));
    await screen.findByText('Declined page 3');

    const offsets = fetchMock.mock.calls.map(([input]) =>
      Number(new URL(String(input), 'http://localhost').searchParams.get('offset') ?? 0),
    );
    expect(offsets).toEqual([0, 30, 0, 30, 60]);
  });

  it('clamps to the last valid page after undo shrinks the result set', async () => {
    let undone = false;
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'DELETE') {
        undone = true;
        return jsonResponse({});
      }
      const offset = Number(
        new URL(String(input), 'http://localhost').searchParams.get('offset') ?? 0,
      );
      if (offset === 30) {
        return jsonResponse({
          declined: undone ? [] : [declined(31, 'Last declined job')],
          total: undone ? 30 : 31,
        });
      }
      return jsonResponse({
        declined: [declined(1, 'First declined job')],
        total: undone ? 30 : 31,
      });
    });

    render(<DeclinedPanel />);
    await screen.findByText('First declined job');
    fireEvent.click(screen.getByRole('button', { name: 'Next declined jobs page' }));
    await screen.findByText('Last declined job');
    fireEvent.click(
      screen.getByRole('button', { name: 'Undo decline of Last declined job at Acme' }),
    );

    expect(await screen.findByText('First declined job')).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByRole('navigation', { name: 'Declined jobs pagination' })).toBeNull(),
    );
    const getOffsets = fetchMock.mock.calls
      .filter(([, init]) => init?.method !== 'DELETE')
      .map(([input]) =>
        Number(new URL(String(input), 'http://localhost').searchParams.get('offset') ?? 0),
      );
    expect(getOffsets).toEqual([0, 30, 30, 0]);
  });

  it('does not show rows from the previous page when navigation fails', async () => {
    fetchMock.mockImplementation(async (input) => {
      const offset = Number(
        new URL(String(input), 'http://localhost').searchParams.get('offset') ?? 0,
      );
      if (offset === 30) return jsonResponse({ error: 'Page unavailable' }, 503);
      return jsonResponse({ declined: [declined(1, 'First declined job')], total: 31 });
    });

    render(<DeclinedPanel />);
    await screen.findByText('First declined job');
    fireEvent.click(screen.getByRole('button', { name: 'Next declined jobs page' }));

    expect(await screen.findByText('Could not load your declined jobs')).toBeTruthy();
    // A 5xx never shows the server's own text.
    expect(screen.queryByText('Page unavailable')).toBeNull();
    expect(screen.getByText(/went wrong on our side/i)).toBeTruthy();
    expect(screen.queryByText('First declined job')).toBeNull();
  });

  it('keeps the surviving rows on screen while the post-undo refresh runs', async () => {
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let listRequests = 0;
    fetchMock.mockImplementation(async (_input, init) => {
      if (init?.method === 'DELETE') return jsonResponse({});
      listRequests += 1;
      if (listRequests > 1) await refreshGate;
      return jsonResponse({
        declined:
          listRequests > 1
            ? [declined(2, 'Second declined job')]
            : [declined(1, 'First declined job'), declined(2, 'Second declined job')],
        total: listRequests > 1 ? 1 : 2,
      });
    });

    render(<DeclinedPanel />);
    await screen.findByText('First declined job');
    // Each row's Undo names its own job, so a screen reader can tell them apart.
    expect(
      screen
        .getAllByRole('button', { name: /^Undo decline of / })
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual([
      'Undo decline of First declined job at Acme',
      'Undo decline of Second declined job at Acme',
    ]);
    fireEvent.click(
      screen.getByRole('button', { name: 'Undo decline of First declined job at Acme' }),
    );

    // The refresh is still in flight — the remaining row must not be replaced
    // by a full-panel spinner.
    await waitFor(() => expect(screen.queryByText('First declined job')).toBeNull());
    expect(screen.getByText('Second declined job')).toBeTruthy();

    releaseRefresh();
    await waitFor(() => expect(listRequests).toBe(2));
    expect(screen.getByText('Second declined job')).toBeTruthy();
  });

  it('removes an undone row even when the follow-up refresh fails', async () => {
    let listRequests = 0;
    fetchMock.mockImplementation(async (_input, init) => {
      if (init?.method === 'DELETE') return jsonResponse({});
      listRequests += 1;
      if (listRequests > 1) return jsonResponse({ error: 'Refresh unavailable' }, 503);
      return jsonResponse({ declined: [declined(1, 'First declined job')], total: 1 });
    });

    render(<DeclinedPanel />);
    await screen.findByText('First declined job');
    fireEvent.click(
      screen.getByRole('button', { name: 'Undo decline of First declined job at Acme' }),
    );

    expect(await screen.findByText('Could not load your declined jobs')).toBeTruthy();
    // A 5xx never shows the server's own text.
    expect(screen.queryByText('Refresh unavailable')).toBeNull();
    expect(screen.getByText(/went wrong on our side/i)).toBeTruthy();
    expect(screen.queryByText('First declined job')).toBeNull();
  });
});
