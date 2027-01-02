/**
 * @vitest-environment happy-dom
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearJobsAccessDenied,
  noteJobsAccessResponse,
  useJobsAccessDenialReason,
  useJobsAccessDenied,
} from './jobsAccessSignal';

afterEach(() => clearJobsAccessDenied());

describe('jobs access signal', () => {
  it('turns on for admin-preview and unverified activation refusals', () => {
    const { result } = renderHook(() => useJobsAccessDenialReason());
    act(() => noteJobsAccessResponse(403, 'forbidden'));
    act(() => noteJobsAccessResponse(401, 'Jobs is in admin preview'));
    expect(result.current).toBe('none');
    act(() => noteJobsAccessResponse(403, 'Jobs is in admin preview'));
    expect(result.current).toBe('admin-preview');
    act(() => noteJobsAccessResponse(403, 'account not activated'));
    expect(result.current).toBe('unverified');
  });

  it('clears for the next account', () => {
    const { result } = renderHook(() => useJobsAccessDenied());
    act(() => noteJobsAccessResponse(403, 'Jobs is in admin preview'));
    expect(result.current).toBe(true);
    act(() => clearJobsAccessDenied());
    expect(result.current).toBe(false);
  });
});
