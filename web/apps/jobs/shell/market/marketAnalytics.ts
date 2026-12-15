import { track, type AnalyticsParams } from '@/lib/analytics/track';

export type MarketAction = NonNullable<AnalyticsParams['market_action']>;

/** One Market interaction (closed set, no ids or free text). */
export function trackMarket(action: MarketAction): void {
  track('jobs_market_action', { market_action: action });
}
