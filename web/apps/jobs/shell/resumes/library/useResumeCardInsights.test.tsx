/**
 * @vitest-environment happy-dom
 */
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Resume, ResumeMapping, ResumeSummary, ResumesApiResult, ResumeVariant } from '../data/resumesApi';

const api = vi.hoisted(() => ({
  getResumeResult: vi.fn(),
  listResumeVariants: vi.fn(),
}));

vi.mock('../data/resumesApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/resumesApi')>();
  return {
    ...actual,
    getResumeResult: api.getResumeResult,
    listResumeVariants: api.listResumeVariants,
  };
});

import { useResumeCardInsights } from './useResumeCardInsights';

const SAMPLE_MAPPING: ResumeMapping = {
  contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: '', location: '', links: [] },
  summary: 'Staff Distributed Systems Engineer building Go and PostgreSQL platforms.',
  skills: [{ name: 'Go', category: 'Languages', tags: [], weight: 1 }],
  experience: [
    {
      company: 'LinearBits',
      role: 'Staff Backend Engineer',
      start: '2022',
      end: 'Present',
      bullets: [{ text: 'Reduced p99 latency by 40% across 150k RPS.', tags: [] }],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
};

function makeSummary(id: string, updatedAt = '2026-12-18T00:00:00Z'): ResumeSummary {
  return {
    id,
    title: `Résumé ${id}`,
    originalFilename: `${id}.pdf`,
    isPublic: false,
    updatedAt,
  };
}

function makeResume(id: string, updatedAt = '2026-12-18T00:00:00Z'): Resume {
  return {
    id,
    ownerProfileId: 'owner-1',
    title: `Résumé ${id}`,
    originalFilename: `${id}.pdf`,
    contentType: 'application/pdf',
    mapping: SAMPLE_MAPPING,
    isPublic: false,
    createdAt: updatedAt,
    updatedAt,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useResumeCardInsights', () => {
  it('does not poison the cache on transient failure and retries cleanly on next refresh', async () => {
    api.getResumeResult
      .mockResolvedValueOnce({ ok: false, status: 503, error: 'service unavailable' })
      .mockResolvedValueOnce({ ok: true, status: 200, data: makeResume('r1') })
      .mockResolvedValueOnce({ ok: true, status: 200, data: makeResume('r1') });

    api.listResumeVariants
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValueOnce([{ id: 'v1' } as ResumeVariant, { id: 'v2' } as ResumeVariant]);

    const { result, rerender } = renderHook(
      ({ list }: { list: readonly ResumeSummary[] }) => useResumeCardInsights(list),
      { initialProps: { list: [makeSummary('r1')] } },
    );

    // 1. getResumeResult fails (ok: false): should not cache poisoned null insight.
    await waitFor(() => expect(api.getResumeResult).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(result.current['r1']).toBeUndefined();

    // 2. Refresh with same updatedAt: retries; this time listResumeVariants rejects -> still not poisoned.
    rerender({ list: [makeSummary('r1')] });
    await waitFor(() => expect(api.getResumeResult).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 10));
    expect(result.current['r1']).toBeUndefined();

    // 3. Subsequent refresh with same updatedAt succeeds and populates full insight.
    rerender({ list: [makeSummary('r1')] });
    await waitFor(() => expect(result.current['r1']?.variantCount).toBe(2));
    expect(result.current['r1']?.role).toBe('Staff Backend Engineer');
    expect(result.current['r1']?.strength).not.toBeNull();
  });

  it('bounds concurrent card insight loads to at most 4 cards in flight and cancels queued loads on unmount', async () => {
    let activeCards = 0;
    let peakActiveCards = 0;
    const pendingResolvers = new Map<string, () => void>();

    api.getResumeResult.mockImplementation((id: string) => {
      activeCards += 1;
      peakActiveCards = Math.max(peakActiveCards, activeCards);
      return new Promise<ResumesApiResult<Resume>>((resolve) => {
        pendingResolvers.set(id, () => {
          activeCards -= 1;
          resolve({ ok: true, status: 200, data: makeResume(id) });
        });
      });
    });
    api.listResumeVariants.mockResolvedValue([]);

    const summaries = Array.from({ length: 9 }, (_, i) => makeSummary(`r${i + 1}`));
    const { result, unmount } = renderHook(() => useResumeCardInsights(summaries));

    await waitFor(() => expect(api.getResumeResult).toHaveBeenCalledTimes(4));
    expect(peakActiveCards).toBe(4);
    expect(activeCards).toBe(4);

    // Completing r1 and r2 lets r5 and r6 start while keeping activeCards <= 4.
    pendingResolvers.get('r1')?.();
    pendingResolvers.get('r2')?.();
    await waitFor(() => expect(api.getResumeResult).toHaveBeenCalledTimes(6));
    expect(peakActiveCards).toBeLessThanOrEqual(4);
    await waitFor(() => expect(result.current['r1']?.role).toBe('Staff Backend Engineer'));

    // Unmounting cancels queued r7..r9 so settling r3..r6 never starts r7..r9.
    unmount();
    for (const id of ['r3', 'r4', 'r5', 'r6']) {
      pendingResolvers.get(id)?.();
    }
    await new Promise((r) => setTimeout(r, 15));
    expect(api.getResumeResult).toHaveBeenCalledTimes(6);
  });

  it('continues draining queued cards when summaries re-renders with a new array reference while 4 loads are in flight', async () => {
    const pendingResolvers = new Map<string, () => void>();
    api.getResumeResult.mockImplementation(
      (id: string) =>
        new Promise<ResumesApiResult<Resume>>((resolve) => {
          pendingResolvers.set(id, () =>
            resolve({ ok: true, status: 200, data: makeResume(id) }),
          );
        }),
    );
    api.listResumeVariants.mockResolvedValue([]);

    const makeBatch = () => Array.from({ length: 7 }, (_, i) => makeSummary(`r${i + 1}`));
    const { result, rerender } = renderHook(
      ({ list }: { list: readonly ResumeSummary[] }) => useResumeCardInsights(list),
      { initialProps: { list: makeBatch() } },
    );

    await waitFor(() => expect(api.getResumeResult).toHaveBeenCalledTimes(4));

    // Re-render with a fresh array instance while r1..r4 are still pending.
    rerender({ list: makeBatch() });

    for (const id of ['r1', 'r2', 'r3', 'r4']) {
      pendingResolvers.get(id)?.();
    }
    await waitFor(() => expect(api.getResumeResult).toHaveBeenCalledTimes(7));

    for (const id of ['r5', 'r6', 'r7']) {
      pendingResolvers.get(id)?.();
    }
    await waitFor(() => expect(result.current['r7']?.role).toBe('Staff Backend Engineer'));
  });
});
