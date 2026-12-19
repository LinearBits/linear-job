import { useCallback, useEffect, useRef } from 'react';
import { useToast } from '@linearbits/shared/ui/toast';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { updateWeeklyGoal } from '@jobs/shell/jobs/data/jobsApi';

/**
 * The weekly application goal. Signed in, it is the account's goal that Home,
 * Settings and Job Companion share; this device keeps a copy for first paint.
 * A failed save puts the last goal back. The setter is null while an admin
 * impersonates the member: the goal is theirs to set.
 */
export function useWeeklyGoal(): [number, ((goal: number) => void) | null] {
  const { prefs, update } = useJobsUiPrefs();
  const signedIn = useSignedIn();
  const { hidden: impersonating } = useJobsPrivateSurface();
  const { push: toast } = useToast();
  const shown = useRef(prefs.weeklyGoal);
  shown.current = prefs.weeklyGoal;
  const latestSave = useRef(0);
  const setGoal = useCallback(
    (weeklyGoal: number) => {
      const previous = shown.current;
      update({ weeklyGoal });
      if (!signedIn) return;
      const save = ++latestSave.current;
      void updateWeeklyGoal(weeklyGoal).then((result) => {
        if (result.ok || save !== latestSave.current) return;
        update({ weeklyGoal: previous });
        toast('Could not save your weekly goal. Try again.', 'bad');
      });
    },
    [signedIn, toast, update],
  );
  return [prefs.weeklyGoal, impersonating ? null : setGoal];
}

/** Keeps this device's copy of the weekly goal in step with the account's. */
export function useAdoptAccountGoal(accountGoal?: number) {
  const ui = useJobsUiPrefs();
  const { prefs, update } = ui;
  const lastAdoptedRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!accountGoal || accountGoal === lastAdoptedRef.current) return;
    lastAdoptedRef.current = accountGoal;
    if (accountGoal !== prefs.weeklyGoal) update({ weeklyGoal: accountGoal });
  }, [accountGoal, prefs.weeklyGoal, update]);
  const effectiveGoal =
    accountGoal && accountGoal > 0 && accountGoal !== lastAdoptedRef.current
      ? accountGoal
      : prefs.weeklyGoal;
  return { ...ui, effectiveGoal };
}
