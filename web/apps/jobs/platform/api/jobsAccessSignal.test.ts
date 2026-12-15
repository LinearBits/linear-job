/**
 * @vitest-environment happy-dom
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearJobsAccessDenied,
  noteJobsAccessResponse,
  useJobsAccessDenied,
} from './jobsAccessSignal';

afterEach(() => clearJobsAccessDenied());

describe('jobs access signal', () => {
  it('turns on only for the admin-preview refusal', () => {
    const { result } = renderHook(() => useJobsAccessDenied());
    act(() => noteJobsAccessResponse(403, 'forbidden'));
    act(() => noteJobsAccessResponse(401, 'Jobs is in admin preview'));
    expect(result.current).toBe(false);
    act(() => noteJobsAccessResponse(403, 'Jobs is in admin preview'));
    expect(result.current).toBe(true);
  });

  it('clears for the next account', () => {
    const { result } = renderHook(() => useJobsAccessDenied());
    act(() => noteJobsAccessResponse(403, 'Jobs is in admin preview'));
    act(() => clearJobsAccessDenied());
    expect(result.current).toBe(false);
  });
});
