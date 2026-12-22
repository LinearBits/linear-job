import { useCallback, useEffect, useRef, useState } from 'react';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useAdoptAccountGoal, useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import { getApplyPreferences } from '@jobs/shell/hub/auto-apply/autoApplyApi';

/** The weekly goal for a page that loads no other goal: reads the account's once. */
export function useAccountWeeklyGoal(): ReturnType<typeof useWeeklyGoal> {
  const signedIn = useSignedIn();
  const [accountGoal, setAccountGoal] = useState<number>();
  const edited = useRef(false);
  useAdoptAccountGoal(accountGoal);
  const [goal, setGoal] = useWeeklyGoal();

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    void getApplyPreferences().then(
      (prefs) => {
        if (alive && !edited.current) setAccountGoal(prefs.weeklyGoal);
      },
      // This device's copy stays shown.
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [signedIn]);

  const edit = useCallback(
    (next: number) => {
      edited.current = true;
      setGoal?.(next);
    },
    [setGoal],
  );
  return [goal, setGoal ? edit : null];
}
