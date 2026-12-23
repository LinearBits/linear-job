import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRightIcon, SearchIcon, StarIcon } from 'lucide-react';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { companyPath, JOBS_PATHS } from '@jobs/jobsPaths';
import { filterRadarCompanies } from '@jobs/lib/radar/radarIndex';
import type { HomeDiscoverData } from './useHomeDiscover';

export function HomeSearchPanel({ data }: { data: HomeDiscoverData }) {
  const signedIn = useSignedIn();
  const titleId = useId();
  const navigate = useNavigate();
  const [draft, setDraft] = useState('');
  const query = draft.trim();
  const matches = query ? filterRadarCompanies(data.companies, { query }) : [];
  const href = query
    ? `${JOBS_PATHS.search}?${new URLSearchParams({ view: 'companies', q: query })}`
    : JOBS_PATHS.search;
  return (
    <section
      aria-labelledby={titleId}
      className={signedIn ? 'jobs-hero' : 'jobs-hero jobs-hero--visitor'}
    >
      <div className="jobs-hero__head">
        <h1 id={titleId} className="jobs-hero__title heading-title">
          Find your next <span className="jobs-hero__brand">tech role</span>
        </h1>
        <p className="jobs-hero__sub">
          {data.total !== undefined
            ? `Explore ${data.total.toLocaleString('en-US')} ${data.total === 1 ? 'employer' : 'employers'} and what they have open.`
            : 'Explore employers and what they have open.'}
        </p>
      </div>
      <form
        role="search"
        aria-label="Companies"
        onSubmit={(e) => {
          e.preventDefault();
          void navigate(href);
        }}
        className="jobs-hero-search bg-field border-border-default"
      >
        <label className="jobs-hero-search__field jobs-hero-search__field--what">
          <SearchIcon className="jobs-hero-search__icon" aria-hidden />
          <input
            id="jobs-home-company-search"
            name="q"
            type="search"
            autoComplete="off"
            placeholder="Search employers, e.g. Stripe"
            aria-label="Search employers"
            value={draft}
            className="jobs-hero-search__input"
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <button tabIndex={0} type="submit" className="jobs-hero-search__go">
          Search companies <ArrowRightIcon className="size-4" aria-hidden />
        </button>
      </form>
      {query && data.total !== undefined ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span role="status" className="text-ink2">
            {matches.length === 0
              ? 'No matching companies'
              : `${matches.length.toLocaleString()} ${matches.length === 1 ? 'company' : 'companies'}`}
          </span>
          {matches.slice(0, 4).map((c) => (
            <Link className="jobs-hero-chip" key={c.s} to={companyPath(c.s)}>
              {c.n}
            </Link>
          ))}
        </div>
      ) : null}
      <div className="jobs-hero__quick">
        <Link className="jobs-hero-chip" to={`${JOBS_PATHS.search}?view=roles`}>
          <SearchIcon className="size-3.5" aria-hidden />
          Search open roles
        </Link>
        <Link className="jobs-hero-chip" to={`${JOBS_PATHS.search}?watchlist=1`}>
          <StarIcon className="size-3.5" aria-hidden />
          My watchlist{data.watching.length > 0 ? ` (${data.watching.length})` : ''}
        </Link>
        <Link className="jobs-hero-chip" to={JOBS_PATHS.pipeline}>
          Open pipeline
        </Link>
      </div>
    </section>
  );
}
