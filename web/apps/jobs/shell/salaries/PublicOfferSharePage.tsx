import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { formatMoney } from '@jobs/lib/format';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { fetchPublicOfferShare } from './offerSharesApi';

interface SharedOfferRow {
  name?: string;
  base?: number;
  bonus?: number;
  equityYearly?: number;
  signOn?: number;
  benefits?: number;
  annualized?: number;
}

export function PublicOfferSharePage() {
  const { slug = '' } = useParams();
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['publicOfferShare', slug],
      queryFn: () => fetchPublicOfferShare(slug),
      enabled: slug.length >= 16,
      staleTime: 60_000,
    },
    runtime.queryClient,
  );

  if (query.isLoading) {
    return (
      <JobsScrollFrame innerClassName="jobs-scroll-frame--editorial p-8">
        <p className="text-sm text-ink3">Loading offer snapshot…</p>
      </JobsScrollFrame>
    );
  }
  if (!query.data) {
    return (
      <JobsScrollFrame innerClassName="jobs-scroll-frame--editorial p-8">
        <div className="jobs-studio-surface mx-auto max-w-lg p-6 text-center">
          <h1 className="jobs-editorial-title text-2xl text-ink">Snapshot unavailable</h1>
          <p className="mt-2 text-sm text-ink2">
            This offer comparison link has expired or been revoked by its owner.
          </p>
          <Link to={JOBS_PATHS.market} className="jobs-btn-hue mt-4 inline-flex">
            Open Offer Studio
          </Link>
        </div>
      </JobsScrollFrame>
    );
  }
  const currency =
    typeof query.data.snapshot.currency === 'string' ? query.data.snapshot.currency : 'USD';
  const rows = Array.isArray(query.data.snapshot.offers)
    ? (query.data.snapshot.offers as SharedOfferRow[])
    : [];
  const fmt = (n: number | undefined) =>
    n && n > 0 ? formatMoney(n, currency, { compact: false, maxFractionDigits: 0 }) : '—';

  return (
    <JobsScrollFrame width="wide" innerClassName="jobs-scroll-frame--editorial py-8">
      <div className="mx-auto grid max-w-4xl gap-5">
        <header>
          <p className="jobs-editorial-kicker">Read-only offer snapshot</p>
          <h1 className="jobs-editorial-title mt-1 text-4xl text-ink">{query.data.title}</h1>
          <p className="mt-1 text-xs text-ink3">
            Link expires {new Date(query.data.expiresAt).toLocaleDateString()}. Figures are shared
            as of {new Date(query.data.createdAt).toLocaleDateString()}.
          </p>
        </header>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {rows.map((row, idx) => (
            <article key={idx} className="jobs-studio-surface grid gap-2 p-5">
              <h2 className="jobs-editorial-title text-xl text-ink">
                {row.name || `Offer ${idx + 1}`}
              </h2>
              <p className="text-2xl font-semibold tabular-nums text-ink">{fmt(row.annualized)}</p>
              <p className="text-xs text-ink3">Annualized total comp</p>
              <dl className="mt-2 grid grid-cols-2 gap-2 border-t border-[var(--jobs-hairline)] pt-3 text-xs">
                <div>
                  <dt className="text-ink3">Base</dt>
                  <dd className="tabular-nums font-medium">{fmt(row.base)}</dd>
                </div>
                <div>
                  <dt className="text-ink3">Bonus</dt>
                  <dd className="tabular-nums font-medium">{fmt(row.bonus)}</dd>
                </div>
                <div>
                  <dt className="text-ink3">Equity / yr</dt>
                  <dd className="tabular-nums font-medium">{fmt(row.equityYearly)}</dd>
                </div>
                <div>
                  <dt className="text-ink3">Sign-on</dt>
                  <dd className="tabular-nums font-medium">{fmt(row.signOn)}</dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      </div>
    </JobsScrollFrame>
  );
}
