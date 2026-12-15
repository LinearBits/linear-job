import { describe, expect, it } from 'vitest';
import {
  distinctSeniorities,
  mergeFacetCounts,
  normalizeFacetCountMap,
  resolveFacetCount,
  tallyFacetValues,
} from '@jobs/shell/hub/job-search/facetCounts';

describe('facetCounts', () => {
  it('trims facet count keys', () => {
    expect(normalizeFacetCountMap({ ' Engineering ': 4, '': 1 })).toEqual({ Engineering: 4 });
  });

  it('replaces counts with the newest answer so an empty dimension shows no stale numbers', () => {
    expect(
      mergeFacetCounts({ workModes: { remote: 812, hybrid: 300 } }, { sources: { lever: 2 } }),
    ).toEqual({ sources: { lever: 2 } });
  });

  it('merges incoming facet maps without dropping previous keys', () => {
    expect(
      mergeFacetCounts(
        { departments: { Engineering: 2 } },
        { departments: { Data: 1 }, sources: { linkedin: 5 } },
      ),
    ).toEqual({
      departments: { Data: 1 },
      sources: { linkedin: 5 },
    });
  });

  it('resolves counts with trimmed option labels', () => {
    expect(resolveFacetCount({ Engineering: 4 }, ' Engineering ')).toBe(4);
    expect(resolveFacetCount({ Engineering: 4 }, 'Data')).toBeUndefined();
  });

  it('tallies trimmed facet values', () => {
    expect(tallyFacetValues(['Engineering', ' Engineering ', '', 'Data'])).toEqual({
      Engineering: 2,
      Data: 1,
    });
  });
});

describe('distinctSeniorities', () => {
  it('lists a level once, keeping the spelling with the most roles or the picked one', () => {
    const counts = { senior: 25_875, Senior: 1, lead: 10 };
    expect(distinctSeniorities(['Senior', 'lead', 'senior'], '', counts)).toEqual([
      'senior',
      'lead',
    ]);
    expect(distinctSeniorities(['senior', 'lead'], 'Senior', counts)).toEqual(['Senior', 'lead']);
  });
});
