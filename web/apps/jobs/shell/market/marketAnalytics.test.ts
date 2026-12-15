/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { resetAnalyticsForTests, sanitizeAnalyticsParams } from '@/lib/analytics/track';
import { resetConsentForTests, setConsent } from '@/lib/consent/consentStore';
import { trackMarket } from './marketAnalytics';

function events(): unknown[] {
  return ((window as Window & { dataLayer?: unknown[] }).dataLayer ?? []).map((entry) =>
    entry && typeof entry === 'object'
      ? Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined))
      : entry,
  );
}

describe('trackMarket', () => {
  beforeEach(() => {
    window.localStorage.clear();
    (window as Window & { dataLayer?: unknown[] }).dataLayer = [];
    resetAnalyticsForTests();
    resetConsentForTests();
  });

  it('records a Market interaction once analytics are accepted', () => {
    setConsent(true);
    trackMarket('drilldown_role');
    expect(events()).toEqual([{ event: 'jobs_market_action', market_action: 'drilldown_role' }]);
  });

  it('drops the event without consent', () => {
    trackMarket('company_prep');
    expect(events()).toEqual([]);
  });

  it('keeps only the closed action vocabulary', () => {
    expect(
      sanitizeAnalyticsParams('jobs_market_action', {
        market_action: 'free text' as never,
        plan: 'pro',
      }),
    ).toEqual({});
  });
});
