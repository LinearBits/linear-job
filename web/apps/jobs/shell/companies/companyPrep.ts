import { pagePath } from '@/lib/navigation/appRoute';

/**
 * Companies with a Learn company-prep portal (`/company-prep?company=<id>`).
 * The portal's own table lives in `shell/company/CompanyPortalPage`; importing
 * it here would pull the whole page into Jobs, so `companyPrep.test.ts` pins
 * this list to the portal's `COMPANIES_DATA` keys instead.
 */
export const COMPANY_PREP_IDS = ['meta', 'google', 'amazon', 'bloomberg', 'uber'] as const;

type CompanyPrepId = (typeof COMPANY_PREP_IDS)[number];

/** Catalog names that are the same interview loop under another name. */
const ALIASES: Readonly<Record<string, CompanyPrepId>> = {
  facebook: 'meta',
  metaplatforms: 'meta',
  alphabet: 'google',
  amazonwebservices: 'amazon',
  aws: 'amazon',
  bloomberglp: 'bloomberg',
  ubertechnologies: 'uber',
};

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isPrepId(value: string): value is CompanyPrepId {
  return (COMPANY_PREP_IDS as readonly string[]).includes(value);
}

/** Learn's prep portal for this employer, or null when Learn has none. */
export function companyPrepHref(company: { name: string; slug: string }): string | null {
  for (const candidate of [normalize(company.name), normalize(company.slug)]) {
    const id = isPrepId(candidate) ? candidate : ALIASES[candidate];
    if (id) return `${pagePath('company-prep')}?company=${id}`;
  }
  return null;
}
