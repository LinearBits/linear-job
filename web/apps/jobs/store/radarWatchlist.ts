import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { jobsAccountScope, jobsAccountScopeWritable, scopedJobsKey } from './jobsAccountScope';
import {
  RADAR_WATCHLIST_KEY,
  loadRadarWatchlist,
  toggleRadarWatchlist,
} from '@jobs/lib/radar/radarIndex';

export function readWatchlist(runtime: AppRuntime = currentAppRuntime()) {
  return loadRadarWatchlist(scopedJobsKey(RADAR_WATCHLIST_KEY, jobsAccountScope(runtime)));
}
export function toggleWatchlist(
  current: readonly string[],
  slug: string,
  runtime: AppRuntime = currentAppRuntime(),
) {
  if (!jobsAccountScopeWritable(runtime)) return { next: [...current], capped: false };
  return toggleRadarWatchlist(
    current,
    slug,
    scopedJobsKey(RADAR_WATCHLIST_KEY, jobsAccountScope(runtime)),
  );
}
