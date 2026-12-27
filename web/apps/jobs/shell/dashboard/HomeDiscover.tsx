import { Link } from 'react-router-dom';
import { ArrowRightIcon, ExternalLinkIcon, PlusIcon, StarIcon } from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { companyPath, JOBS_PATHS } from '@jobs/jobsPaths';
import { radarBoardUrl, radarProviderLabel } from '@jobs/lib/radar/radarIndex';
import type { HomeDiscoverData } from './useHomeDiscover';

export function HomeDiscover({ data }: { data: HomeDiscoverData }) {
  const { featured, watching, total, error, retry } = data;
  return (
    <section aria-labelledby="jobs-home-companies" className="jobs-home-section">
      <header className="jobs-home-section__head jobs-discover-head">
        <div>
          <h2 id="jobs-home-companies" className="jobs-home-section__title heading-section">
            Companies
          </h2>
          <p className="jobs-home-section__hint">
            Check openings on each employer’s site, then save a role to track it.
          </p>
        </div>
        <Link to={JOBS_PATHS.search} className="jobs-card__link">
          All companies <ArrowRightIcon className="size-3.5" aria-hidden />
        </Link>
      </header>
      {error ? (
        <p role="alert" className="jobs-home-empty">
          {error}{' '}
          <button tabIndex={0} className="jobs-card__link" onClick={retry} type="button">
            Try again
          </button>
        </p>
      ) : total === undefined ? (
        <ul aria-label="Loading companies" aria-busy="true" className="jobs-company-grid">
          {Array.from({ length: 8 }, (_, index) => (
            <li key={index}>
              <Skeleton className="h-20 w-full" />
            </li>
          ))}
        </ul>
      ) : !featured.length ? (
        <p className="jobs-home-empty">
          No employers to show here.{' '}
          <Link className="jobs-card__link" to={JOBS_PATHS.search}>
            Browse the directory
          </Link>
        </p>
      ) : (
        <ul className="jobs-company-grid">
          {featured.map((company) => {
            const board = radarBoardUrl(company);
            const pinned = watching.some((item) => item.s === company.s);
            return (
              <li key={company.s} className="flex min-w-0 flex-col gap-2 p-3">
                <div className="flex items-center gap-1.5">
                  {pinned ? (
                    <StarIcon
                      aria-label="Pinned"
                      className="size-3.5 shrink-0 fill-current text-accent"
                    />
                  ) : null}
                  <h3 className="truncate text-sm font-semibold text-ink" title={company.n}>
                    <Link
                      to={companyPath(company.s)}
                      className="jobs-touch-link hover:text-accent"
                    >
                      {company.n}
                    </Link>
                  </h3>
                </div>
                <span className="text-xs text-ink3">{radarProviderLabel(company.p)}</span>
                <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1">
                  {board ? (
                    <a
                      href={board}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${company.n} careers page`}
                      className="jobs-card__link"
                    >
                      Careers <ExternalLinkIcon className="size-3" aria-hidden />
                    </a>
                  ) : null}
                  <Link
                    to={companyPath(company.s, { add: true })}
                    className="jobs-card__link"
                    aria-label={`Save a role at ${company.n}`}
                  >
                    <PlusIcon className="size-3" aria-hidden />
                    Save role
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
