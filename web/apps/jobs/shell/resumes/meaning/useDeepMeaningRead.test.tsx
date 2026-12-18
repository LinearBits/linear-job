/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ResumesApiResult,
  ResumeMapping,
  ResumeMeaningInference,
  ResumeMeaningResponse,
} from '../data/resumesApi';
import type { MeaningAudience } from './semanticMeaning';

const api = vi.hoisted(() => ({
  inferResumeMeanings: vi.fn(),
}));

vi.mock('../data/resumesApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/resumesApi')>();
  return {
    ...actual,
    inferResumeMeanings: api.inferResumeMeanings,
  };
});

import { useDeepMeaningRead } from './useDeepMeaningRead';

function makeMapping(summary: string): ResumeMapping {
  return {
    contact: { name: 'Ada', email: 'ada@example.com', phone: '', location: '', links: [] },
    summary,
    skills: [],
    experience: [],
    projects: [],
    education: [],
    certifications: [],
  };
}

function makeInference(thesis: string): ResumeMeaningInference {
  return {
    executiveThesis: thesis,
    perceivedLevel: 'Staff SWE',
    sixSecondVerdict: 'Strong systems depth',
    hiddenStrengths: [],
    narrativeGaps: [],
    bulletSubtexts: [],
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useDeepMeaningRead', () => {
  it('discards stale in-flight inference and suppresses toast when mapping or resumeId changes mid-flight', async () => {
    let resolveFirst!: (res: ResumesApiResult<ResumeMeaningResponse>) => void;
    let resolveSecond!: (res: ResumesApiResult<ResumeMeaningResponse>) => void;

    api.inferResumeMeanings
      .mockImplementationOnce(
        () =>
          new Promise<ResumesApiResult<ResumeMeaningResponse>>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<ResumesApiResult<ResumeMeaningResponse>>((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const onToast = vi.fn();
    const onAiNotConfigured = vi.fn();
    const mappingV1 = makeMapping('v1');
    const mappingV2 = makeMapping('v2');

    const { result, rerender } = renderHook(
      (props: { resumeId: string; mapping: ResumeMapping; audience: MeaningAudience }) =>
        useDeepMeaningRead({
          resumeId: props.resumeId,
          mapping: props.mapping,
          audience: props.audience,
          targetRole: 'Staff Engineer',
          isGuest: false,
          aiRoute: { available: true, source: 'personal', provider: 'openai', model: 'gpt-4o' },
          onAiNotConfigured,
          onToast,
        }),
      {
        initialProps: {
          resumeId: 'resume-1',
          mapping: mappingV1,
          audience: 'hiring_manager' as MeaningAudience,
        },
      },
    );

    let firstRunPromise!: Promise<void>;
    act(() => {
      firstRunPromise = result.current.run();
    });
    expect(result.current.busy).toBe(true);
    expect(api.inferResumeMeanings).toHaveBeenCalledTimes(1);

    // Re-entrancy guard blocks duplicate concurrent run while busy.
    await act(async () => {
      await result.current.run();
    });
    expect(api.inferResumeMeanings).toHaveBeenCalledTimes(1);

    // User switches résumé / edits mapping while first request is still in flight.
    rerender({ resumeId: 'resume-2', mapping: mappingV2, audience: 'hiring_manager' });
    expect(result.current.busy).toBe(false);
    expect(result.current.inference).toBeNull();

    // User starts a new read for resume-2.
    let secondRunPromise!: Promise<void>;
    act(() => {
      secondRunPromise = result.current.run();
    });
    expect(result.current.busy).toBe(true);
    expect(api.inferResumeMeanings).toHaveBeenCalledTimes(2);

    // Stale resume-1 response arrives first: must NOT overwrite inference, clear busy, or toast!
    await act(async () => {
      resolveFirst({
        ok: true,
        status: 200,
        data: {
          resumeId: 'resume-1',
          audience: 'hiring_manager',
          inference: makeInference('stale-v1'),
        },
      });
      await firstRunPromise;
    });
    expect(result.current.inference).toBeNull();
    expect(result.current.busy).toBe(true);
    expect(onToast).not.toHaveBeenCalled();

    // Fresh resume-2 response arrives: updates state and toasts once.
    await act(async () => {
      resolveSecond({
        ok: true,
        status: 200,
        data: {
          resumeId: 'resume-2',
          audience: 'hiring_manager',
          inference: makeInference('fresh-v2'),
        },
      });
      await secondRunPromise;
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.inference?.executiveThesis).toBe('fresh-v2');
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith('The AI read is ready below.');
  });

  it('discards stale beforeRun completion if mapping changed while saving', async () => {
    let finishSave!: (saved: boolean) => void;
    const beforeRun = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finishSave = resolve;
        }),
    );
    const onToast = vi.fn();

    const { result, rerender } = renderHook(
      (props: { mapping: ResumeMapping }) =>
        useDeepMeaningRead({
          resumeId: 'resume-1',
          mapping: props.mapping,
          audience: 'recruiter',
          targetRole: '',
          isGuest: false,
          aiRoute: null,
          beforeRun,
          onAiNotConfigured: vi.fn(),
          onToast,
        }),
      { initialProps: { mapping: makeMapping('before') } },
    );

    let runPromise!: Promise<void>;
    act(() => {
      runPromise = result.current.run();
    });
    expect(result.current.busy).toBe(true);

    rerender({ mapping: makeMapping('edited-mid-save') });
    expect(result.current.busy).toBe(false);

    await act(async () => {
      finishSave(true);
      await runPromise;
    });
    expect(api.inferResumeMeanings).not.toHaveBeenCalled();
    expect(onToast).not.toHaveBeenCalled();
  });
});
