import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Plus, Search, Star } from 'lucide-react';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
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
    ? `${JOBS_PATHS.companies}?${new URLSearchParams({ q: query })}`
    : JOBS_PATHS.companies;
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
            ? `Explore ${data.total.toLocaleString('en-US')} ${data.total === 1 ? 'employer' : 'employers'} on Company Radar.`
            : 'Explore employer careers pages with Company Radar.'}
        </p>
      </div>
      <form
        role="search"
        aria-label="Company Radar"
        onSubmit={(e) => {
          e.preventDefault();
          void navigate(href);
        }}
        className="jobs-hero-search bg-field border-border-default"
      >
        <label className="jobs-hero-search__field jobs-hero-search__field--what">
          <Search className="jobs-hero-search__icon" aria-hidden />
          <input
            id="jobs-home-company-search"
            name="q"
            type="search"
            autoComplete="off"
            placeholder="Company name or hiring platform"
            aria-label="Search employers"
            value={draft}
            className="jobs-hero-search__input"
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <button type="submit" className="jobs-hero-search__go">
          Search companies <ArrowRight className="size-4" aria-hidden />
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
            <Link
              className="jobs-hero-chip"
              key={c.s}
              to={`${JOBS_PATHS.companies}?${new URLSearchParams({ q: c.n })}`}
            >
              {c.n}
            </Link>
          ))}
        </div>
      ) : null}
      <div className="jobs-hero__quick">
        <Link className="jobs-hero-chip" to={JOBS_PATHS.search}>
          <Plus className="size-3.5" aria-hidden />
          Save a role
        </Link>
        <Link className="jobs-hero-chip" to={`${JOBS_PATHS.companies}?watchlist=1`}>
          <Star className="size-3.5" aria-hidden />
          My watchlist{data.watching.length > 0 ? ` (${data.watching.length})` : ''}
        </Link>
        <Link className="jobs-hero-chip" to={JOBS_PATHS.pipeline}>
          Open pipeline
        </Link>
      </div>
    </section>
  );
}
