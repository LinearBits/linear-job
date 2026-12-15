/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMapping, ResumeVariant } from '../data/resumesApi';
import { notifyResumeVariantSaved } from '../data/resumeVariantSaved';
import { EMPTY_TARGET } from './targetJob';
import type { TargetJobState } from './useTargetJob';

const api = vi.hoisted(() => ({ listResumeVariantsResult: vi.fn() }));
const toast = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('../data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/resumesApi')>()),
  listResumeVariantsResult: api.listResumeVariantsResult,
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => toast }));

import { useStudioTailor } from './useStudioTailor';

const variant = (id: string) => ({ id, label: id }) as ResumeVariant;
const target = { isSet: false, target: EMPTY_TARGET, keywords: [] } as unknown as TargetJobState;

function renderTailor(resumeId = 'r1') {
  return renderHook(() =>
    useStudioTailor({
      resumeId,
      title: 'Main',
      mapping: {} as ResumeMapping,
      canSaveVariants: true,
      target,
      setMapping: vi.fn(),
      takeSnapshot: vi.fn(),
      onAiNotConfigured: vi.fn(),
    }),
  );
}

describe('useStudioTailor', () => {
  afterEach(() => vi.clearAllMocks());

  it('lists a version saved from Matches or Translate without a reload', async () => {
    api.listResumeVariantsResult.mockResolvedValue({ ok: true, data: [variant('v1')] });
    const { result } = renderTailor();
    act(() => result.current.ensureVariants());
    await waitFor(() => expect(result.current.variants.map((v) => v.id)).toEqual(['v1']));

    act(() => notifyResumeVariantSaved('r1', variant('v2')));
    act(() => notifyResumeVariantSaved('other-resume', variant('v3')));

    expect(result.current.variants.map((v) => v.id)).toEqual(['v2', 'v1']);
    expect(api.listResumeVariantsResult).toHaveBeenCalledTimes(1);
  });

  it('keeps a version saved while the list is still loading', async () => {
    let finish: (list: ResumeVariant[]) => void = () => {};
    api.listResumeVariantsResult.mockReturnValue(
      new Promise((resolve) => (finish = (data) => resolve({ ok: true, data }))),
    );
    const { result } = renderTailor();
    act(() => result.current.ensureVariants());

    act(() => notifyResumeVariantSaved('r1', variant('v2')));
    await act(async () => finish([variant('v1')]));

    expect(result.current.variants.map((v) => v.id)).toEqual(['v2', 'v1']);
  });

  it('offers a retry when the saved variants cannot load', async () => {
    api.listResumeVariantsResult
      .mockResolvedValueOnce({ ok: false, error: 'Could not reach the server' })
      .mockResolvedValueOnce({ ok: true, data: [variant('v1')] });
    const { result } = renderTailor();
    act(() => result.current.ensureVariants());
    await waitFor(() => expect(toast.push).toHaveBeenCalled());
    const [message, tone, action] = toast.push.mock.calls[0]!;
    expect([message, tone, action.label]).toEqual([
      'Could not load your saved variants.',
      'bad',
      'Retry',
    ]);

    act(() => result.current.ensureVariants());
    expect(api.listResumeVariantsResult).toHaveBeenCalledTimes(1);
    act(() => action.onClick());
    act(() => result.current.ensureVariants());
    await waitFor(() => expect(result.current.variants.map((v) => v.id)).toEqual(['v1']));
    expect(api.listResumeVariantsResult).toHaveBeenCalledTimes(2);
  });
});
