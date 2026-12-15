import { useEffect, useState } from 'react';
import { listCompanyWatches, type CompanyWatchRecord } from '@jobs/shell/jobs/data/featuresApi';

/**
 * The account's company watches: null until they load (signed in only), with
 * `failed` set when the read did not answer and `retry` to read again.
 */
export function useCompanyWatches(signedIn: boolean) {
  const [watches, setWatches] = useState<CompanyWatchRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // Alerts are an account feature: a guest would only collect a 401.
    if (!signedIn) {
      setWatches(null);
      return;
    }
    let live = true;
    setFailed(false);
    void Promise.resolve(listCompanyWatches())
      .catch(() => null)
      .then((rows) => {
        if (!live) return;
        if (rows) setWatches(rows);
        else setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [signedIn, attempt]);
  return { watches, setWatches, failed, retry: () => setAttempt((n) => n + 1) };
}
