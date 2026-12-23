/** @vitest-environment happy-dom */
import { createElement, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { GuestSaveFailureNotice } from '@jobs/shell/components/GuestSaveFailureNotice';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { tryWriteGuestJson, useGuestSaveFailure } from './guestSaveFailure';
import { createGuestResume, listGuestResumes, updateGuestResume } from './resumesStore';

function fillStorage() {
  return vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  window.localStorage.clear();
});

describe('guest saves on a full device (W15)', () => {
  it('reports a refused write and clears it once that key saves again', () => {
    const runtime = createTestRuntime();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(RuntimeProvider, { runtime, children });
    const { result } = renderHook(() => useGuestSaveFailure(), { wrapper });
    const full = fillStorage();
    act(() => {
      expect(tryWriteGuestJson('jobs:test', { a: 1 })).toBe(false);
    });
    expect(result.current).toEqual({ key: 'jobs:test', reason: 'quota' });
    full.mockRestore();
    act(() => {
      expect(tryWriteGuestJson('jobs:test', { a: 1 })).toBe(true);
    });
    expect(result.current).toBeNull();
  });

  it('warns when a guest résumé edit did not reach storage, until a save lands', () => {
    render(<GuestSaveFailureNotice />);
    const resume = createGuestResume({
      title: 'CV',
      originalFilename: 'cv.pdf',
      contentType: 'application/pdf',
    });
    expect(screen.queryByRole('alert')).toBeNull();

    const full = fillStorage();
    act(() => {
      updateGuestResume(resume.id, { title: 'CV edited' });
    });
    expect(screen.getByRole('alert').textContent).toMatch(/Browser storage is full/);
    expect(listGuestResumes().find((r) => r.id === resume.id)?.title).toBe('CV edited');
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEYS.GUEST_RESUMES) ?? '{}');
    expect(stored.items[0].title).toBe('CV');

    full.mockRestore();
    act(() => {
      updateGuestResume(resume.id, { title: 'CV saved' });
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stays dismissed for the same problem', () => {
    render(<GuestSaveFailureNotice />);
    fillStorage();
    act(() => {
      tryWriteGuestJson('jobs:test', 1);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss storage warning' }));
    act(() => {
      tryWriteGuestJson('jobs:test', 2);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
