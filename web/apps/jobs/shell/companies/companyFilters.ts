import type { DirectoryCompany } from './companyDirectoryApi';

const QUICK_FILTERS = [
  { id: 'all', label: 'All', matches: () => true },
  {
    id: 'surge',
    label: 'New this week',
    matches: (company: DirectoryCompany) => company.newRoles7d > 0,
  },
  {
    id: 'remote',
    label: 'Remote',
    matches: (company: DirectoryCompany) => company.remoteShare > 0,
  },
  {
    id: 'large',
    label: '10+ open roles',
    matches: (company: DirectoryCompany) => company.openRoles >= 10,
  },
] as const;

export type CompanyFilter = (typeof QUICK_FILTERS)[number]['id'];

export function companyFilters(companies: DirectoryCompany[]) {
  return QUICK_FILTERS.map(({ id, label, matches }) => ({
    id,
    label,
    companies: companies.filter(matches),
  }));
}
