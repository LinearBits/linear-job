import { Link } from 'react-router-dom';
import { jobSearchPath } from '../marketPaths';
import { trackMarket } from '../marketAnalytics';
import { CardEmpty, CompanyLogo, formatCount } from '../marketUi';
import type { PulseCompany } from './marketPulseApi';

/** Employers ranked by tech roles they posted in the window; each opens its roles in search. */
export function PulseCompanies({ companies, days }: { companies: PulseCompany[]; days: number }) {
  if (companies.length === 0) {
    return (
      <CardEmpty
        title={`No new postings in the last ${days} days`}
        hint="Companies show here as soon as they post new tech roles."
      />
    );
  }
  return (
    <ol
      aria-label={`Companies posting the most tech roles in the last ${days} days`}
      className="-mx-2 grid grid-cols-[minmax(0,1fr)]"
    >
      {companies.map((company, index) => (
        <li key={company.companyId || company.slug || company.name}>
          <Link
            to={jobSearchPath({ company: company.slug || company.name })}
            onClick={() => trackMarket('drilldown_company')}
            title={company.name}
            className="jobs-row flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <span
              aria-hidden
              className="w-4 shrink-0 text-right text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3"
            >
              {index + 1}
            </span>
            <CompanyLogo
              name={company.name}
              slug={company.slug}
              logoUrl={company.logoUrl}
              size="xs"
            />
            <span className="min-w-0 flex-1 truncate text-[length:var(--fs-sm,0.8125rem)] font-medium text-ink">
              {company.name}
            </span>
            <span className="shrink-0 text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3">
              {formatCount(company.openRoles)} open
              <span className="sr-only"> tech {company.openRoles === 1 ? 'role' : 'roles'}</span>
            </span>
            <span className="w-12 shrink-0 text-right text-[length:var(--fs-xs,0.75rem)] font-medium tabular-nums text-accent">
              +{formatCount(company.newRoles)}
              <span className="sr-only"> new in the last {days} days</span>
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}
