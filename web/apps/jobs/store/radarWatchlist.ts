import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import {
  jobsAccountScope,
  jobsAccountScopeWritable,
  scopedJobsKey,
} from './jobsAccountScope';
import {
  RADAR_WATCHLIST_KEY,
  loadRadarWatchlist,
  toggleRadarWatchlist,
} from '@jobs/lib/radar/radarIndex';

export function readWatchlist(runtime?: AppRuntime) {
  return loadRadarWatchlist(scopedJobsKey(RADAR_WATCHLIST_KEY, jobsAccountScope(runtime)));
}
export function toggleWatchlist(
  current: readonly string[],
  slug: string,
  runtime?: AppRuntime,
) {
  if (!jobsAccountScopeWritable(runtime)) return { next: [...current], capped: false };
  return toggleRadarWatchlist(
    current,
    slug,
    scopedJobsKey(RADAR_WATCHLIST_KEY, jobsAccountScope(runtime)),
  );
}
