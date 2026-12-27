/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

const autoApply = vi.hoisted(() => ({
  pageAnswers: vi.fn(),
  pageCoverLetters: vi.fn(),
  listInbox: vi.fn(),
  getApplyPreferences: vi.fn(),
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...autoApply,
}));
const getApplication = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getApplication,
}));
const fetchBillingMe = vi.hoisted(() => vi.fn());
vi.mock('@linearbits/shared/billing/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchBillingMe,
}));
const adoptGoal = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/dashboard/useWeeklyGoal', () => ({
  useAdoptAccountGoal: adoptGoal,
  useWeeklyGoal: () => [10, vi.fn()],
}));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));

import { DAILY_JOBS_METER } from '@jobs/platform/api/dailyJobLimitSignal';
import { useDailyJobsLeft } from '@jobs/hooks/useDailyJobsLeft';
import { useAnswerLibraryData } from './apply/answers/useAnswerLibraryData';
import { useCoverLetterLibrary } from './apply/cover-letters/useCoverLetterLibrary';
import { useApplicationPosting } from './pipeline/applications/useApplicationPosting';
import { useInboxUpdatesFeed } from './pipeline/inbox/useInboxUpdatesFeed';
import { useAccountWeeklyGoal } from './settings/useAccountWeeklyGoal';

let runtime = createAppRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);

beforeEach(() => {
  runtime = createAppRuntime();
});
afterEach(() => {
  cleanup();
  runtime.dispose();
  vi.clearAllMocks();
});

/** Leaves the screen; the next one opens in a later task, as in a browser. */
async function leave(screen: { unmount: () => void }) {
  screen.unmount();
  await new Promise((resolve) => setTimeout(resolve, 5));
}

const answerPage = (...ids: string[]) => ({
  answers: ids.map((id) => ({ id, category: 'general' })),
  totals: { general: ids.length },
  stats: { coveredCategories: 0, defaultCount: 0 },
});

describe('returning to a Jobs screen', () => {
  it('lists an answer saved elsewhere since the last visit', async () => {
    autoApply.pageAnswers.mockResolvedValueOnce(answerPage('a1'));
    const first = renderHook(() => useAnswerLibraryData(true, undefined), { wrapper });
    await waitFor(() => expect(first.result.current.answers).toHaveLength(1));
    await leave(first);

    autoApply.pageAnswers.mockResolvedValueOnce(answerPage('a1', 'a2'));
    const second = renderHook(() => useAnswerLibraryData(true, undefined), { wrapper });
    await waitFor(() => expect(second.result.current.answers).toHaveLength(2));
  });

  it('lists a cover letter saved elsewhere since the last visit', async () => {
    autoApply.pageCoverLetters.mockResolvedValueOnce({ coverLetters: [{ id: 'l1' }] });
    const first = renderHook(() => useCoverLetterLibrary(true), { wrapper });
    await waitFor(() => expect(first.result.current.letters).toHaveLength(1));
    await leave(first);

    autoApply.pageCoverLetters.mockResolvedValueOnce({
      coverLetters: [{ id: 'l1' }, { id: 'l2' }],
    });
    const second = renderHook(() => useCoverLetterLibrary(true), { wrapper });
    await waitFor(() => expect(second.result.current.letters).toHaveLength(2));
  });

  it('reads an edited job description again', async () => {
    const row = { id: 'app-1', detailOmitted: true } as unknown as Application;
    getApplication.mockResolvedValueOnce({ capturedDescription: 'Old text' });
    const first = renderHook(() => useApplicationPosting(row), { wrapper });
    await waitFor(() => expect(first.result.current.app.capturedDescription).toBe('Old text'));
    await leave(first);

    getApplication.mockResolvedValueOnce({ capturedDescription: 'New text' });
    const second = renderHook(() => useApplicationPosting(row), { wrapper });
    await waitFor(() => expect(second.result.current.app.capturedDescription).toBe('New text'));
  });

  it('counts the jobs added since the last look at the daily limit', async () => {
    const me = (left: number) => ({
      limits: { [DAILY_JOBS_METER]: 20 },
      balances: { [DAILY_JOBS_METER]: left },
    });
    fetchBillingMe.mockResolvedValueOnce(me(5));
    const first = renderHook(() => useDailyJobsLeft(true), { wrapper });
    await waitFor(() => expect(first.result.current?.left).toBe(5));
    await leave(first);

    fetchBillingMe.mockResolvedValueOnce(me(1));
    const second = renderHook(() => useDailyJobsLeft(true), { wrapper });
    await waitFor(() => expect(second.result.current?.left).toBe(1));
  });

  it('never puts back the weekly goal from an earlier visit', async () => {
    autoApply.getApplyPreferences.mockResolvedValueOnce({ weeklyGoal: 5 });
    const first = renderHook(() => useAccountWeeklyGoal(), { wrapper });
    await waitFor(() => expect(adoptGoal).toHaveBeenCalledWith(5));
    await leave(first);
    adoptGoal.mockClear();

    autoApply.getApplyPreferences.mockResolvedValueOnce({ weeklyGoal: 12 });
    renderHook(() => useAccountWeeklyGoal(), { wrapper });
    await waitFor(() => expect(adoptGoal).toHaveBeenCalledWith(12));
    expect(adoptGoal).not.toHaveBeenCalledWith(5);
  });

  it('shows no inbox update from an earlier visit as new', async () => {
    const page = (unread: number) => ({
      notifications: unread ? [{ id: 'n1', kind: 'reminder', title: 't', body: '' }] : [],
      unread,
      total: unread,
      offset: 0,
    });
    const params = { signedIn: true, searchText: '', retryKey: 0, reportFeed: vi.fn() };
    autoApply.listInbox.mockResolvedValueOnce(page(1));
    const first = renderHook(() => useInboxUpdatesFeed(params), { wrapper });
    await waitFor(() => expect(first.result.current.updatesUnread).toBe(1));
    await leave(first);

    const seen: number[] = [];
    autoApply.listInbox.mockResolvedValueOnce(page(0));
    const second = renderHook(
      () => {
        const feed = useInboxUpdatesFeed(params);
        seen.push(feed.updatesUnread);
        return feed;
      },
      { wrapper },
    );
    await waitFor(() => expect(second.result.current.updatesLoading).toBe(false));
    await waitFor(() => expect(autoApply.listInbox).toHaveBeenCalledTimes(2));
    expect(seen).not.toContain(1);
  });
});

it('keeps answers loaded with "Show more" through a session refresh', async () => {
  autoApply.pageAnswers.mockResolvedValue({ ...answerPage('a1'), totals: { general: 2 } });
  const { result } = renderHook(() => useAnswerLibraryData(true, undefined), { wrapper });
  await waitFor(() => expect(result.current.answers).toHaveLength(1));
  autoApply.pageAnswers.mockResolvedValueOnce({ ...answerPage('a2'), totals: { general: 2 } });
  await act(() => result.current.loadMore('general'));
  expect(result.current.answers).toHaveLength(2);

  await act(async () => runtime.refreshAccountState());
  expect(result.current.answers).toHaveLength(2);
});
