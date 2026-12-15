/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resume, ResumeMapping, ResumeSnapshotRecord } from '../data/resumesApi';
import { readDraft, writeDraft } from './resumeHistory';

const api = vi.hoisted(() => ({
  listResumeSnapshots: vi.fn(),
  createResumeSnapshot: vi.fn(),
  deleteResumeSnapshot: vi.fn(),
  updateResumeSnapshotMeta: vi.fn(),
}));
vi.mock('../data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/resumesApi')>()),
  ...api,
}));

import { useResumeHistory } from './useResumeHistory';

const RESUME_ID = '11111111-1111-4111-8111-111111111111';
const mapping = (summary: string): ResumeMapping =>
  ({ contact: { name: 'Sam' }, summary, skills: [], experience: [] }) as unknown as ResumeMapping;
const resume = {
  id: RESUME_ID,
  title: 'Main',
  mapping: mapping('saved'),
  isPublic: false,
  updatedAt: '2026-12-01T00:00:00Z',
} as unknown as Resume;
const record: ResumeSnapshotRecord = {
  id: 'snap-1',
  resumeId: RESUME_ID,
  ownerProfileId: 'p1',
  title: 'Main',
  label: 'Before the rewrite',
  kind: 'manual',
  note: '',
  mapping: mapping('older'),
  createdAt: '2026-11-30T00:00:00Z',
};

beforeEach(() => {
  localStorage.clear();
  api.listResumeSnapshots.mockResolvedValue({ ok: true, data: [record] });
  api.createResumeSnapshot.mockResolvedValue({ ok: false, error: 'skip' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('useResumeHistory', () => {
  it('puts a version back and says so when the delete fails', async () => {
    api.deleteResumeSnapshot.mockResolvedValue(false);
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useResumeHistory({
        resume,
        title: 'Main',
        mapping: resume.mapping,
        isDirty: false,
        enabled: true,
        apply: vi.fn(),
        onError,
      }),
    );
    await waitFor(() => expect(result.current.snapshots.some((s) => s.id === 'snap-1')).toBe(true));
    act(() => result.current.remove('snap-1'));
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(result.current.snapshots.some((s) => s.id === 'snap-1')).toBe(true);
  });

  it('keeps writing the recovery draft while the recovery banner is up', async () => {
    writeDraft(RESUME_ID, {
      savedAt: '2026-11-30T00:00:00Z',
      baseUpdatedAt: resume.updatedAt,
      title: 'Main',
      mapping: mapping('from the crash'),
    });
    const { result, rerender } = renderHook(
      ({ summary, dirty }: { summary: string; dirty: boolean }) =>
        useResumeHistory({
          resume,
          title: 'Main',
          mapping: mapping(summary),
          isDirty: dirty,
          enabled: true,
          apply: vi.fn(),
        }),
      { initialProps: { summary: 'saved', dirty: false } },
    );
    expect(result.current.pendingDraft?.mapping.summary).toBe('from the crash');
    // Opening with nothing unsaved leaves the banner's draft stored.
    expect(readDraft(RESUME_ID)?.mapping.summary).toBe('from the crash');

    rerender({ summary: 'typed under the banner', dirty: true });
    await waitFor(() =>
      expect(readDraft(RESUME_ID)?.mapping.summary).toBe('typed under the banner'),
    );
    expect(result.current.pendingDraft?.mapping.summary).toBe('from the crash');
  });
});
