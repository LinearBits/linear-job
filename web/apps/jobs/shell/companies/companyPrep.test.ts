import { describe, expect, it } from 'vitest';
import { COMPANIES_DATA } from '@/surfaces/marketing/company/CompanyPortalPage';
import { COMPANY_PREP_IDS, companyPrepHref } from './companyPrep';

describe('companyPrep', () => {
  it('lists exactly the companies the Learn prep portal covers', () => {
    expect([...COMPANY_PREP_IDS].sort()).toEqual(Object.keys(COMPANIES_DATA).sort());
  });

  it('links an employer to its portal by name, slug or a known alias', () => {
    expect(companyPrepHref({ name: 'Google', slug: 'google' })).toBe(
      '/company-prep?company=google',
    );
    expect(companyPrepHref({ name: 'Meta Platforms', slug: 'meta-platforms' })).toBe(
      '/company-prep?company=meta',
    );
    expect(companyPrepHref({ name: 'Amazon Web Services', slug: 'aws' })).toBe(
      '/company-prep?company=amazon',
    );
  });

  it('offers no portal link for an employer Learn has no prep for', () => {
    expect(companyPrepHref({ name: 'Stripe', slug: 'stripe' })).toBeNull();
    expect(companyPrepHref({ name: 'Uber Freight', slug: 'uber-freight' })).toBeNull();
  });
});
