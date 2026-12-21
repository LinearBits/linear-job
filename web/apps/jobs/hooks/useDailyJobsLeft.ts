import { useEffect, useState } from 'react';
import { fetchBillingMe, isBillingMeHidden } from '@linearbits/shared/billing/api';
import { DAILY_JOBS_METER, useDailyJobLimit } from '@jobs/platform/api/dailyJobLimitSignal';

export interface DailyJobsLeft {
  left: number;
  limit: number;
}

/** Jobs a capped plan can still add today; null when unlimited or unknown. */
export function useDailyJobsLeft(signedIn: boolean): DailyJobsLeft | null {
  const [value, setValue] = useState<DailyJobsLeft | null>(null);
  const refused = useDailyJobLimit() !== null;
  useEffect(() => {
    if (!signedIn) {
      setValue(null);
      return;
    }
    let live = true;
    void fetchBillingMe()
      .then((me) => {
        if (!live || !me || isBillingMeHidden(me)) return;
        const limit = me.limits?.[DAILY_JOBS_METER];
        const left = me.balances?.[DAILY_JOBS_METER];
        if (limit === undefined || left === undefined || limit < 0 || left < 0) return;
        setValue({ left, limit });
      })
      .catch(() => {
        // The server still enforces the limit; the count is only a hint.
      });
    return () => {
      live = false;
    };
  }, [signedIn]);
  return value && refused ? { ...value, left: 0 } : value;
}
