import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useAdoptAccountGoal, useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import { getApplyPreferences } from '@jobs/shell/hub/auto-apply/autoApplyApi';

/** The weekly goal for a page that loads no other goal: reads the account's once. */
export function useAccountWeeklyGoal(): ReturnType<typeof useWeeklyGoal> {
  const { queryClient } = useAppRuntime();
  const signedIn = useSignedIn();
  const [accountGoal, setAccountGoal] = useState<number>();
  const edited = useRef(false);
  useAdoptAccountGoal(accountGoal);
  const [goal, setGoal] = useWeeklyGoal();

  const prefsQuery = useQuery(
    {
      queryKey: ['jobs', 'accountWeeklyGoal'],
      enabled: signedIn,
      queryFn: () => getApplyPreferences(),
      ...LIVE_READ,
    },
    queryClient,
  );

  useEffect(() => {
    if (signedIn && prefsQuery.data && !edited.current) {
      setAccountGoal(prefsQuery.data.weeklyGoal);
    }
  }, [prefsQuery.data, signedIn]);

  const edit = useCallback(
    (next: number) => {
      edited.current = true;
      setGoal?.(next);
    },
    [setGoal],
  );
  return [goal, setGoal ? edit : null];
}
