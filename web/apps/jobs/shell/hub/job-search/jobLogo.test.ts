// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';

import { jobLogoUrl } from './jobLogo';

describe('jobLogoUrl', () => {
  it('prefers the feed logo, then a bundled mark by name or slug', () => {
    expect(
      jobLogoUrl({
        companyLogoUrl: 'https://cdn.test/a.png',
        companyName: 'Uber',
        companySlug: '',
      }),
    ).toBe('https://cdn.test/a.png');
    expect(jobLogoUrl({ companyLogoUrl: '', companyName: 'Uber', companySlug: '' })).toMatch(
      /^https?:\/\//,
    );
    expect(
      jobLogoUrl({ companyLogoUrl: '', companyName: 'Acme', companySlug: '' }),
    ).toBeUndefined();
  });

  it('never turns an Object.prototype key into a logo URL', () => {
    for (const name of ['constructor', 'Constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(
        jobLogoUrl({ companyLogoUrl: '', companyName: name, companySlug: '' }),
      ).toBeUndefined();
      expect(
        jobLogoUrl({ companyLogoUrl: '', companyName: 'Unknown Co', companySlug: name }),
      ).toBeUndefined();
    }
  });
});
