import { useState } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAccountIdentity } from '@/platform/session/useAccountSession';
import {
  accountQuery,
  cancelAccountQuery,
  setAccountQueryData,
  useAccountQuery,
} from '@/platform/api/query/accountQuery';
import {
  RADAR_WATCHLIST_KEY,
  RADAR_WATCHLIST_LIMIT,
  saveRadarWatchlist,
} from '@jobs/lib/radar/radarIndex';
import { getJobsSettings, setRadarPin } from '@jobs/platform/api/jobsSettingsApi';
import {
  jobsAccountScope,
  jobsPreferenceAccess,
  scopedJobsKey,
} from '@jobs/store/jobsAccountScope';
import { readWatchlist, toggleWatchlist } from '@jobs/store/radarWatchlist';

const radarPins = accountQuery(
  ['jobs', 'radar-pins'],
  async () => {
    const settings = await getJobsSettings();
    if (!settings) throw new Error('Could not load watchlist');
    return settings.radarWatchlist ?? null;
  },
  { staleTime: 0 },
);

export function useRadarWatchlist() {
  const runtime = useAppRuntime();
  const access = jobsPreferenceAccess(runtime);
  const scope = jobsAccountScope(runtime);
  const identity = useAccountIdentity();
  const sync = access === 'account';
  const remote = useAccountQuery(sync ? radarPins : null);
  const [local, setLocal] = useState(() => ({ scope, pins: readWatchlist(runtime) }));
  const [pending, setPending] = useState<string | null>(null);
  const [issue, setIssue] = useState<'full' | 'save' | 'temporary' | null>(null);
  const localPins = local.scope === scope ? local.pins : readWatchlist(runtime);
  const pins = access === 'readonly' ? [] : (sync && remote.data) || localPins;
  const disabled = access === 'readonly' || pending !== null || (sync && remote.isLoading);

  async function toggle(slug: string) {
    if (disabled || scope !== jobsAccountScope(runtime) || access !== jobsPreferenceAccess(runtime))
      return;
    const add = !pins.includes(slug);
    if (add && pins.length >= RADAR_WATCHLIST_LIMIT) {
      setIssue('full');
      return;
    }
    if (!sync) {
      const { next } = toggleWatchlist(pins, slug, runtime);
      setLocal({ scope, pins: next });
      setIssue(
        JSON.stringify(next) !== JSON.stringify(readWatchlist(runtime)) ? 'temporary' : null,
      );
      return;
    }
    setIssue(null);
    setPending(slug);
    try {
      const saved = await setRadarPin(slug, add, pins);
      if (!saved) throw new Error('Watchlist was not saved');
      await cancelAccountQuery(identity, radarPins);
      if (scope !== jobsAccountScope(runtime) || jobsPreferenceAccess(runtime) !== 'account')
        return;
      setAccountQueryData(identity, radarPins, saved);
      saveRadarWatchlist(saved, scopedJobsKey(RADAR_WATCHLIST_KEY, scope));
      setLocal({ scope, pins: saved });
      if (add && !saved.includes(slug)) setIssue('full');
    } catch {
      setIssue('save');
    } finally {
      setPending(null);
    }
  }
  return {
    pins,
    toggle,
    disabled,
    pending,
    issue,
    unavailable: sync && remote.isError,
    retry: remote.refetch,
  };
}
