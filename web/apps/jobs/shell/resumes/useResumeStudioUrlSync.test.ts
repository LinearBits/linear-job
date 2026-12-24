/**
 * @vitest-environment happy-dom
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resume } from './data/resumesApi';
import { useResumeStudioUrlSync } from './useResumeStudioUrlSync';

const getResumeResult = vi.fn();

vi.mock('./data/resumesApi', () => ({
  getResumeResult: (...args: unknown[]) => getResumeResult(...args),
}));

const getGuestResumeAsApi = vi.fn<(id: string) => Resume | null>(() => null);
const isGuestResumeId = vi.fn<(id: string) => boolean>(() => false);

vi.mock('@jobs/store/guestPersistence', () => ({
  getGuestResumeAsApi: (id: string) => getGuestResumeAsApi(id),
  isGuestResumeId: (id: string) => isGuestResumeId(id),
}));

function resume(id: string): Resume {
  return { id, title: id } as unknown as Resume;
}

function argsFor(searchParams: URLSearchParams, refs: ReturnType<typeof freshRefs>) {
  return {
    loading: false,
    searchParams,
    useLocalResumes: false,
    syncResumeSearch: vi.fn(),
    setView: vi.fn(),
    setActiveResume: vi.fn(),
    setOpenError: vi.fn(),
    setOpening: vi.fn(),
    ...refs,
  };
}

function freshRefs() {
  return {
    editorDirtyRef: { current: false },
    focusedResumeCacheRef: { current: null as Resume | null },
    activeResumeRef: { current: null as Resume | null },
    openRequestRef: { current: 0 },
  };
}

describe('useResumeStudioUrlSync', () => {
  beforeEach(() => {
    getResumeResult.mockReset();
    getGuestResumeAsApi.mockReset().mockReturnValue(null);
    isGuestResumeId.mockReset().mockReturnValue(false);
  });

  it('never cloud-fetches a guest local-* resume id after sign-in', async () => {
    const localId = 'local-03355958-e0b1-4202-9d0d-3d1894d88a71';
    isGuestResumeId.mockImplementation((id: string) => id === localId);
    getGuestResumeAsApi.mockReturnValue(resume(localId));

    const refs = freshRefs();
    const setActiveResume = vi.fn();
    renderHook(() =>
      useResumeStudioUrlSync({
        ...argsFor(new URLSearchParams(`view=editor&resume=${localId}`), refs),
        useLocalResumes: true,
        setActiveResume,
      }),
    );

    await waitFor(() => expect(setActiveResume).toHaveBeenCalledWith(resume(localId)));
    expect(getResumeResult).not.toHaveBeenCalled();
  });

  /**
   * The `finally` that retires the spinner is guarded on the request id alone, not
   * on `cancelled`. This is the path that needs it: the effect re-runs mid-fetch and
   * takes the `activeResumeRef` early return, which cancels the in-flight open
   * WITHOUT bumping `openRequestRef` — so a `!cancelled` guard would strand the
   * spinner with no later run to clear it.
   */
  it('clears the spinner when an in-flight open is cancelled by a same-resume re-run', async () => {
    let settle!: (value: unknown) => void;
    getResumeResult.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );

    const refs = freshRefs();
    const setOpening = vi.fn();
    const base = argsFor(new URLSearchParams('view=editor&resume=r1'), refs);

    const { rerender } = renderHook((props) => useResumeStudioUrlSync(props), {
      initialProps: { ...base, setOpening },
    });

    await waitFor(() => expect(getResumeResult).toHaveBeenCalledWith('r1'));
    expect(setOpening).toHaveBeenCalledWith({ id: 'r1', target: 'editor' });
    const requestIdBefore = refs.openRequestRef.current;

    // The resume lands by another route while the fetch is still in flight; the
    // next effect run short-circuits on it and never bumps openRequestRef.
    refs.activeResumeRef.current = resume('r1');
    rerender({
      ...argsFor(new URLSearchParams('view=editor&resume=r1'), refs),
      setOpening,
    });
    expect(refs.openRequestRef.current).toBe(requestIdBefore);

    settle({ ok: true, data: resume('r1') });

    await waitFor(() => expect(setOpening).toHaveBeenCalledWith(null));
  });

  it('leaves the spinner to the newer open when a second resume supersedes the first', async () => {
    const pending = new Promise(() => {});
    getResumeResult
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(Promise.resolve({ ok: true, data: resume('r2') }));

    const refs = freshRefs();
    const setOpening = vi.fn();

    const { rerender } = renderHook((props) => useResumeStudioUrlSync(props), {
      initialProps: {
        ...argsFor(new URLSearchParams('view=editor&resume=r1'), refs),
        setOpening,
      },
    });

    await waitFor(() => expect(getResumeResult).toHaveBeenCalledWith('r1'));

    rerender({
      ...argsFor(new URLSearchParams('view=editor&resume=r2'), refs),
      setOpening,
    });

    await waitFor(() => expect(setOpening).toHaveBeenCalledWith(null));
    // The superseded r1 open must not have been the one that cleared it.
    expect(refs.openRequestRef.current).toBe(2);
  });

  it('stays put when the caller declines to leave, and redirects by replacing history', async () => {
    getResumeResult.mockResolvedValue({ ok: false, error: 'gone' });
    const refs = freshRefs();
    const setView = vi.fn();
    const setActiveResume = vi.fn();
    const syncResumeSearch = vi.fn();
    const confirmLeave = vi.fn(() => false);

    const { rerender } = renderHook((props) => useResumeStudioUrlSync(props), {
      initialProps: {
        ...argsFor(new URLSearchParams(''), refs),
        setView,
        setActiveResume,
        syncResumeSearch,
        confirmLeave,
      },
    });
    expect(confirmLeave).toHaveBeenCalledWith({
      view: 'hub',
      resumeId: null,
      search: expect.any(URLSearchParams),
    });
    expect(setView).not.toHaveBeenCalled();
    expect(setActiveResume).not.toHaveBeenCalled();

    confirmLeave.mockReturnValue(true);
    rerender({
      ...argsFor(new URLSearchParams('view=editor&resume=r9'), refs),
      setView,
      setActiveResume,
      syncResumeSearch,
      confirmLeave,
    });
    await waitFor(() =>
      expect(syncResumeSearch).toHaveBeenCalledWith({ view: 'hub' }, { replace: true }),
    );
  });
});
