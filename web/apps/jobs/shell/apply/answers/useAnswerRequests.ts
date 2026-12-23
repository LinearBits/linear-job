import { useCallback, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  ANSWER_REQUESTS_CHANGED,
  listAnswerRequests,
  type AnswerRequest,
} from '../ai-apply/learningApi';

const EMPTY_REQUESTS: { requests: AnswerRequest[]; total: number } = {
  requests: [],
  total: 0,
};

/**
 * Questions AI Apply met on real forms and could not answer. Refetches when an
 * answer is saved anywhere (ANSWER_REQUESTS_CHANGED) and when the tab regains
 * focus. A failed refresh retains the last known questions and exposes retry.
 */
export function useAnswerRequests(): {
  requests: AnswerRequest[];
  total: number;
  error: string | null;
  reload: () => void;
} {
  const signedIn = useSignedIn();
  const { queryClient } = useAppRuntime();
  const { data, isError, refetch } = useQuery(
    {
      queryKey: ['jobs', 'ai-apply', 'answer-requests'],
      enabled: signedIn,
      staleTime: 0,
      queryFn: ({ signal }) => listAnswerRequests(signal),
    },
    queryClient,
  );
  const reload = useCallback(() => {
    if (signedIn) void refetch();
  }, [signedIn, refetch]);

  useEffect(() => {
    window.addEventListener(ANSWER_REQUESTS_CHANGED, reload);
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener(ANSWER_REQUESTS_CHANGED, reload);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);

  if (!signedIn) {
    return { ...EMPTY_REQUESTS, error: null, reload };
  }

  return {
    ...(data ?? EMPTY_REQUESTS),
    error: isError ? 'Could not load unanswered application questions.' : null,
    reload,
  };
}
