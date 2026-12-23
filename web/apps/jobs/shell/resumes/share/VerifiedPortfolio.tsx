import { AwardIcon, CheckCircle2Icon, ExternalLinkIcon } from 'lucide-react';
import type { SharedResume } from './resumeShareApi';

type Portfolio = NonNullable<SharedResume['verifiedPortfolio']>;

export function VerifiedPortfolio({ portfolio }: { portfolio: Portfolio }) {
  const stats = [
    ['Solved challenges', portfolio.solvedCount],
    ['Mastered', portfolio.masteredCount],
    ['Peak streak', `${portfolio.bestStreakDays}d`],
  ] as const;
  return (
    <section
      aria-label="Verified LinearBits Engineering Portfolio"
      className="mt-4 rounded-xl border border-edge bg-panel p-4 shadow-theme-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[length:var(--fs-sm)] font-semibold text-ink">
          <AwardIcon className="size-4 text-good" aria-hidden />
          Verified LinearBits Practice &amp; Credentials
        </h2>
        <span className="inline-flex items-center gap-1 rounded-full bg-good/10 px-2.5 py-0.5 text-[11px] font-medium text-good">
          <CheckCircle2Icon className="size-3" aria-hidden />
          Cryptographically signed
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-edge bg-bg px-3 py-2">
            <dt className="text-[11px] text-ink3">{label}</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {portfolio.credentials.length > 0 ? (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {portfolio.credentials.map((credential) => (
            <li
              key={credential.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-edge bg-bg px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">{credential.title}</p>
                <p className="text-[11px] text-ink3">
                  {credential.subjectKind} · Issued{' '}
                  {new Date(credential.issuedAt).toLocaleDateString(undefined, {
                    month: 'short',
                    year: 'numeric',
                  })}
                </p>
              </div>
              {credential.verifyPath ? (
                <a
                  href={credential.verifyPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-edge px-2 py-1 text-[11px] font-medium text-ink2 hover:text-ink"
                >
                  Verify
                  <ExternalLinkIcon className="size-3" aria-hidden />
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
