import { describe, expect, it } from 'vitest';
import {
  filterRadarCompanies,
  loadCompanyRadar,
  radarBoardUrl,
  radarIndustry,
  radarIndustryLabel,
  RADAR_WATCHLIST_LIMIT,
  toggleRadarWatchlist,
  type RadarCompany,
} from './radarIndex';
import {
  computeOfferComp,
  estimateBandPercentile,
  listStaticCompBands,
} from './staticCompBenchmarks';

describe('bundled company directory', () => {
  it('loads all 2,414 companies with zero network fetches', async () => {
    const data = await loadCompanyRadar();
    expect(data.version).toBe(1);
    expect(data.count).toBe(2414);
    expect(data.companies.length).toBe(2414);
    expect(data.providers.ashby).toBeGreaterThan(500);
    expect(data.providers.greenhouse).toBeGreaterThan(500);
    expect(data.companies.every((c) => Boolean(c.i))).toBe(true);
    expect(data.companies.find((c) => c.s === 'stripe')?.i).toBe('financial');
    expect(data.companies.find((c) => c.s === 'abbott')?.i).toBe('medical');
  });

  it('builds direct live ATS URLs across major providers', () => {
    const cases: [RadarCompany, string][] = [
      [
        { n: 'Anthropic', s: 'anthropic', p: 'greenhouse', t: 'anthropic' },
        'https://job-boards.greenhouse.io/anthropic',
      ],
      [{ n: 'Cursor', s: 'cursor', p: 'ashby', t: 'cursor' }, 'https://jobs.ashbyhq.com/cursor'],
      [
        { n: 'AngelList', s: 'angellist', p: 'lever', t: 'angellist' },
        'https://jobs.lever.co/angellist',
      ],
      [
        { n: 'Adobe', s: 'adobe', p: 'workday', t: 'adobe.wd5/external_experienced' },
        'https://adobe.wd5.myworkdayjobs.com/external_experienced',
      ],
      [
        { n: 'RipplingCo', s: 'ripplingco', p: 'rippling', t: 'boom-supersonic' },
        'https://ats.rippling.com/boom-supersonic/jobs',
      ],
      [
        { n: 'Canva', s: 'canva', p: 'smartrecruiters', t: 'Canva' },
        'https://jobs.smartrecruiters.com/Canva',
      ],
    ];
    for (const [company, want] of cases) {
      expect(radarBoardUrl(company)).toBe(want);
    }
  });

  it('filters by text, industry, provider, and watchlist and enforces watchlist cap', () => {
    const sample: RadarCompany[] = [
      { n: 'Anthropic', s: 'anthropic', p: 'greenhouse', t: 'anthropic', i: 'technology' },
      { n: 'Stripe', s: 'stripe', p: 'greenhouse', t: 'stripe', i: 'financial' },
      { n: 'Abbott', s: 'abbott', p: 'workday', t: 'abbott', i: 'medical' },
      { n: 'Cursor', s: 'cursor', p: 'ashby', t: 'cursor', i: 'technology' },
    ];
    expect(filterRadarCompanies(sample, { query: 'curs' }).map((c) => c.s)).toEqual(['cursor']);
    expect(filterRadarCompanies(sample, { query: 'medical' }).map((c) => c.s)).toEqual(['abbott']);
    expect(filterRadarCompanies(sample, { industries: ['financial'] }).map((c) => c.s)).toEqual([
      'stripe',
    ]);
    expect(radarIndustry(sample[1])).toBe('financial');
    expect(radarIndustryLabel(sample[2].i)).toBe('Medical');
    expect(filterRadarCompanies(sample, { providers: ['greenhouse'] }).map((c) => c.s)).toEqual([
      'anthropic',
      'stripe',
    ]);
    expect(
      filterRadarCompanies(sample, { watchlistOnly: true, watchlist: new Set(['stripe']) }).map(
        (c) => c.s,
      ),
    ).toEqual(['stripe']);

    const full = Array.from({ length: RADAR_WATCHLIST_LIMIT }, (_, i) => `co-${i}`);
    expect(toggleRadarWatchlist(full, 'overflow').capped).toBe(true);
    expect(toggleRadarWatchlist(full, 'co-0').next.length).toBe(RADAR_WATCHLIST_LIMIT - 1);
  });
});

describe('Salaries & offers static benchmarks', () => {
  it('computes total compensation and percentile placement accurately', () => {
    const comp = computeOfferComp({
      baseSalary: 200_000,
      annualBonusPct: 10,
      signOnBonus: 25_000,
      equityTotal: 160_000,
      equityVestYears: 4,
      benefitsAnnual: 5_000,
      ptoDays: 20,
    });
    expect(comp.annualBonus).toBe(20_000);
    expect(comp.annualEquity).toBe(40_000);
    expect(comp.recurringTotalComp).toBe(265_000);
    expect(comp.year1TotalComp).toBe(290_000);
    expect(comp.effectiveHourly).toBeGreaterThan(130);

    const bands = listStaticCompBands('us_tier1', 'backend');
    const senior = bands.find((b) => b.level === 'senior')!;
    expect(estimateBandPercentile(senior.p50, senior)).toBe(50);
    expect(estimateBandPercentile(senior.p75, senior)).toBe(75);
  });
});
