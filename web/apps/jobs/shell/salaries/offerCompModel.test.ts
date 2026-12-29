import { describe, expect, it } from 'vitest';
import {
  buildCounterOfferScript,
  computeVestingTimeline,
  estimateTakeHome,
} from './offerCompModel';

describe('offerCompModel', () => {
  it('computes 4-year vesting timeline with sign-on in year 1 only', () => {
    const years = computeVestingTimeline({
      base: 180000,
      bonus: 20000,
      equityTotal4Yr: 200000,
      signOn: 30000,
      benefits: 10000,
      scheduleId: 'backloaded',
      equityGrowthPct: 0,
    });
    expect(years).toHaveLength(4);
    expect(years[0]?.signOn).toBe(30000);
    expect(years[0]?.vestedEquity).toBe(10000);
    expect(years[1]?.signOn).toBe(0);
    expect(years[3]?.vestedEquity).toBe(80000);
  });

  it('produces net take-home and COL-adjusted estimates', () => {
    const sf = estimateTakeHome(240000, 'sf');
    const austin = estimateTakeHome(240000, 'austin');
    expect(austin.netAnnual).toBeGreaterThan(sf.netAnnual);
    expect(austin.colAdjustedPower).toBeGreaterThan(sf.colAdjustedPower);
  });

  it('drafts a competing-offer counter script', () => {
    const text = buildCounterOfferScript({
      companyName: 'Acme',
      roleTitle: 'Staff Engineer',
      currentBase: 190000,
      currentAnnualTotal: 250000,
      targetTotal: 290000,
      competingName: 'LinearBits',
      competingTotal: 295000,
      currencyFormatter: (n) => `$${n.toLocaleString('en-US')}`,
    });
    expect(text).toContain('Acme');
    expect(text).toContain('LinearBits');
    expect(text).toContain('$45,000');
  });
});
