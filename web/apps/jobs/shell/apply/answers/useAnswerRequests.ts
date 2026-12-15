import { useCallback, useEffect, useState } from 'react';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  ANSWER_REQUESTS_CHANGED,
  listAnswerRequests,
  type AnswerRequest,
} from '../ai-apply/learningApi';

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
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<{ requests: AnswerRequest[]; total: number }>({
    requests: [],
    total: 0,
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!signedIn) {
      setError(null);
      setState({ requests: [], total: 0 });
      return;
    }
    const ctrl = new AbortController();
    listAnswerRequests(ctrl.signal)
      .then((next) => {
        if (!ctrl.signal.aborted) {
          setState(next);
          setError(null);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError('Could not load unanswered application questions.');
      });
    return () => ctrl.abort();
  }, [signedIn, tick]);

  useEffect(() => {
    window.addEventListener(ANSWER_REQUESTS_CHANGED, reload);
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener(ANSWER_REQUESTS_CHANGED, reload);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);

  return { ...state, error, reload };
}
