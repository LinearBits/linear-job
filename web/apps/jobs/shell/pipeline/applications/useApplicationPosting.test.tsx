// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

const getApplication = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({ getApplication }));

import { useApplicationPosting } from './useApplicationPosting';

const full = (id: string, capturedDescription: string, updatedAt = '1') =>
  ({ id, updatedAt, status: 'saved', capturedDescription }) as Application;
const short = (id: string, updatedAt = '1') =>
  ({ id, updatedAt, status: 'saved', detailOmitted: true }) as Application;

const open = (row: Application) =>
  renderHook((next: Application) => useApplicationPosting(next), { initialProps: row });

describe('useApplicationPosting', () => {
  beforeEach(() => getApplication.mockReset());
  afterEach(cleanup);

  it('reads the description a list row leaves out, once per application', async () => {
    getApplication.mockImplementation(async (id: string) => full(id, `Posting ${id}`));
    const { result, rerender } = open(short('a'));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.app.capturedDescription).toBe('Posting a'));
    expect(result.current.loading).toBe(false);

    rerender(short('b'));
    expect(result.current.app.capturedDescription).toBeUndefined();
    await waitFor(() => expect(result.current.app.capturedDescription).toBe('Posting b'));
    rerender(short('a'));
    expect(result.current.app.capturedDescription).toBe('Posting a');
    expect(getApplication).toHaveBeenCalledTimes(2);
  });

  it('never blanks a loaded description when a live update brings a short row', async () => {
    getApplication.mockResolvedValue(full('a', 'Posting'));
    const { result, rerender } = open(short('a'));
    await waitFor(() => expect(result.current.app.capturedDescription).toBe('Posting'));
    rerender({ ...short('a', '2'), status: 'applied' });
    expect(result.current.app).toMatchObject({
      status: 'applied',
      updatedAt: '2',
      capturedDescription: 'Posting',
    });
    // A save's answer is complete, and the short row after it keeps that text.
    rerender(full('a', 'Posting, edited', '3'));
    expect(result.current.app.capturedDescription).toBe('Posting, edited');
    rerender(short('a', '4'));
    expect(result.current.app.capturedDescription).toBe('Posting, edited');
    expect(result.current.loading).toBe(false);
    expect(getApplication).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for a complete row, and can retry a failed read', async () => {
    const { result, rerender } = open(full('a', 'Posting'));
    expect(result.current.app.capturedDescription).toBe('Posting');
    expect(getApplication).not.toHaveBeenCalled();

    getApplication.mockRejectedValueOnce(new Error('offline'));
    rerender(short('b'));
    await waitFor(() => expect(result.current.retry).toBeTruthy());
    expect(result.current.loading).toBe(false);
    getApplication.mockResolvedValue(full('b', 'Posting b'));
    act(() => result.current.retry?.());
    await waitFor(() => expect(result.current.app.capturedDescription).toBe('Posting b'));
  });
});
