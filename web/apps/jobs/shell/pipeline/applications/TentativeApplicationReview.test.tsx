/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { TentativeApplicationReview } from './TentativeApplicationReview';
import { filterPipelineRows } from './pipelineView';
const api = vi.hoisted(() => ({ fetch: vi.fn(), changed: vi.fn() }));
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult: api.fetch }));
vi.mock('@jobs/lib/events/applicationsChanged', () => ({
  notifyApplicationsChanged: api.changed,
}));
const app = { id: 'candidate', jobTitle: 'Engineer', jobCompany: 'Example' } as Application;
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
describe('forwarded application review', () => {
  it('keeps unconfirmed entries unsubmitted, and saves only after review', async () => {
    api.fetch.mockResolvedValue({ ok: true, data: { application: app } });
    const reviewed = vi.fn();
    render(<TentativeApplicationReview app={app} onReviewed={reviewed} />);
    expect(api.fetch).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Actual application date')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm application' }));
    await waitFor(() => expect(reviewed).toHaveBeenCalledOnce());
    const body = JSON.parse(api.fetch.mock.calls[0]![1].body);
    expect(body).toEqual({
      title: 'Engineer',
      company: 'Example',
      status: 'saved',
      appliedAt: null,
    });
  });
  it('requires an actual date for submitted stages and preserves edited fields after a failure', async () => {
    api.fetch.mockResolvedValue({ ok: false, error: 'Could not save review' });
    const dirty = vi.fn();
    render(<TentativeApplicationReview app={app} onDirtyChange={dirty} />);
    fireEvent.change(screen.getByLabelText('Confirmed stage'), {
      target: { value: 'interviewing' },
    });
    const date = screen.getByLabelText('Actual application date') as HTMLInputElement;
    expect(date.required).toBe(true);
    fireEvent.change(date, { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Platform Engineer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm application' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Could not save review'),
    );
    expect((screen.getByLabelText('Role') as HTMLInputElement).value).toBe('Platform Engineer');
    expect(JSON.parse(api.fetch.mock.calls[0]![1].body).appliedAt).toBe(
      new Date('2026-11-01T12:00:00').toISOString(),
    );
    expect(dirty).toHaveBeenLastCalledWith(true);
    expect(api.changed).not.toHaveBeenCalled();
  });
  it('takes today from the device calendar, not the UTC date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Late evening west of UTC and early morning east of it are a different UTC day.
    const now = new Date(2026, 10, 17, 23, 30);
    vi.setSystemTime(now);
    api.fetch.mockResolvedValue({ ok: true, data: { application: app } });
    render(<TentativeApplicationReview app={app} />);
    fireEvent.change(screen.getByLabelText('Confirmed stage'), { target: { value: 'applied' } });
    const date = screen.getByLabelText('Actual application date') as HTMLInputElement;
    expect(date.max).toBe('2026-11-17');
    fireEvent.change(date, { target: { value: '2026-11-17' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm application' }));
    await waitFor(() => expect(api.fetch).toHaveBeenCalled());
    expect(JSON.parse(api.fetch.mock.calls[0]![1].body).appliedAt).toBe(now.toISOString());
  });
  it('saves a past date at local noon, so the tracker files it under that day east of UTC', async () => {
    vi.stubEnv('TZ', 'Pacific/Auckland');
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Pacific/Auckland');
    api.fetch.mockResolvedValue({ ok: true, data: { application: app } });
    render(<TentativeApplicationReview app={app} />);
    fireEvent.change(screen.getByLabelText('Confirmed stage'), { target: { value: 'applied' } });
    fireEvent.change(screen.getByLabelText('Actual application date'), {
      target: { value: '2026-11-10' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm application' }));
    await waitFor(() => expect(api.fetch).toHaveBeenCalled());
    const appliedAt = JSON.parse(api.fetch.mock.calls[0]![1].body).appliedAt as string;
    const saved = [{ id: 'saved', status: 'applied', notes: '', appliedAt }] as Application[];
    const found = filterPipelineRows(
      saved,
      new URLSearchParams('from=2026-11-10&to=2026-11-10'),
      new Map(),
    );
    expect(found.map((row) => row.id)).toEqual(['saved']);
  });
});
