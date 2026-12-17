import { jobsAccountScopeWritable, scopedJobsKey } from './jobsAccountScope';
import {
  RADAR_WATCHLIST_KEY,
  loadRadarWatchlist,
  toggleRadarWatchlist,
} from '@jobs/lib/radar/radarIndex';

export function readWatchlist() {
  return loadRadarWatchlist(scopedJobsKey(RADAR_WATCHLIST_KEY));
}
export function toggleWatchlist(current: readonly string[], slug: string) {
  if (!jobsAccountScopeWritable()) return { next: [...current], capped: false };
  return toggleRadarWatchlist(current, slug, scopedJobsKey(RADAR_WATCHLIST_KEY));
}
