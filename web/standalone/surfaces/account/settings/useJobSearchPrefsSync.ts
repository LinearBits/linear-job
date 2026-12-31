import { useEffect } from 'react';
import { getUserSettings, mergeSettingsNamespace } from '@/platform/api/userSettingsApi';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  JOB_SEARCH_PREFS_SETTINGS_FIELD,
  adoptJobSearchPrefs,
  useJobSearchPrefs,
} from '../../../store/user-prefs/jobSearchPrefs';

export function useJobSearchPrefsSync(): void {
  const auth = useAuthOptional();
  const prefs = useJobSearchPrefs();
  const userId = auth && !auth.isAnonymous ? auth.userId : null;

  useEffect(() => {
    if (!userId) return;
    void getUserSettings().then((res) => {
      if (!res.ok || !res.data?.jobs || typeof res.data.jobs !== 'object') return;
      const discovery = (res.data.jobs as Record<string, unknown>)[
        JOB_SEARCH_PREFS_SETTINGS_FIELD
      ];
      if (discovery) adoptJobSearchPrefs(discovery);
    });
  }, [userId]);

  useEffect(() => {
    if (!userId || prefs.updatedAt === 0) return;
    void mergeSettingsNamespace('jobs', (current) => ({
      ...(typeof current === 'object' && current !== null ? current : {}),
      [JOB_SEARCH_PREFS_SETTINGS_FIELD]: prefs,
    }));
  }, [prefs, userId]);
}
