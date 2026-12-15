import { useEffect, useState } from 'react';
import { Award, CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';
import { pageTitle, useDocumentTitle } from '@/hooks/useDocumentTitle';
import { ResumeTemplate } from '../ResumeTemplate';
import { fetchSharedResume, type SharedResume } from './resumeShareApi';

/**
 * `/jobs/r/{slug}` — a résumé someone shared by link. Read-only, no sign-in,
 * no Jobs chrome; a switched-off or unknown link says so plainly. Learn renders
 * it outside the Jobs router and its access gate (see jobsPublicSubpath).
 */
interface PublicResumeViewProps {
  slug: string;
  preview: boolean;
}

export function PublicResumeView({ slug, preview }: PublicResumeViewProps) {
  return <PublicResumeContent key={`${slug}:${preview}`} slug={slug} preview={preview} />;
}

function PublicResumeContent({ slug, preview }: PublicResumeViewProps) {
  const [state, setState] = useState<{
    resume: SharedResume | null;
    error: string | null;
    loading: boolean;
  }>({
    resume: null,
    error: null,
    loading: true,
  });

  useEffect(() => {
    const ctrl = new AbortController();
    fetchSharedResume(slug, preview, ctrl.signal)
      .then((resume) => {
        if (!ctrl.signal.aborted) setState({ resume, error: null, loading: false });
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted)
          setState({
            resume: null,
            error: err instanceof Error ? err.message : 'Could not load',
            loading: false,
          });
      });
    return () => ctrl.abort();
  }, [slug, preview]);

  const name = state.resume?.mapping?.contact?.name;
  useDocumentTitle(name ? `${name} · Résumé` : pageTitle('Résumé'));

  if (state.loading) {
    return (
      <div className="grid min-h-[60vh] place-items-center">
        <p role="status" className="flex items-center gap-2 text-[length:var(--fs-sm)] text-ink3">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading résumé…
        </p>
      </div>
    );
  }
  if (!state.resume) {
    return (
      <div className="mx-auto grid min-h-[60vh] max-w-md place-items-center px-4 text-center">
        <div className="grid gap-2">
          <h1 className="text-[length:var(--fs-lg)] font-semibold text-ink">
            {state.error ? 'Could not load this résumé' : 'This link is not active'}
          </h1>
          <p className="text-[length:var(--fs-sm)] text-ink3">
            {state.error ?? 'The owner may have switched it off, or the address has a typo.'}
          </p>
        </div>
      </div>
    );
  }
  const portfolio = state.resume.verifiedPortfolio;
  return (
    <article className="mx-auto w-full max-w-[52rem] px-3 py-6 sm:px-6">
      <h1 className="sr-only">{name || state.resume.title}</h1>
      <div className="overflow-hidden rounded-xl border border-edge bg-white shadow-theme-md">
        <ResumeTemplate mapping={state.resume.mapping} />
      </div>
      {portfolio ? (
        <section
          aria-label="Verified LinearBits Engineering Portfolio"
          className="mt-4 rounded-xl border border-edge bg-panel p-4 shadow-theme-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[length:var(--fs-sm)] font-semibold text-ink">
              <Award className="size-4 text-good" aria-hidden />
              Verified LinearBits Practice &amp; Credentials
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-good/10 px-2.5 py-0.5 text-[11px] font-medium text-good">
              <CheckCircle2 className="size-3" aria-hidden />
              Cryptographically signed
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-lg border border-edge bg-bg px-3 py-2">
              <dt className="text-[11px] text-ink3">Solved challenges</dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-ink">
                {portfolio.solvedCount}
              </dd>
            </div>
            <div className="rounded-lg border border-edge bg-bg px-3 py-2">
              <dt className="text-[11px] text-ink3">Mastered</dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-ink">
                {portfolio.masteredCount}
              </dd>
            </div>
            <div className="rounded-lg border border-edge bg-bg px-3 py-2">
              <dt className="text-[11px] text-ink3">Peak streak</dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-ink">
                {portfolio.bestStreakDays}d
              </dd>
            </div>
          </dl>
          {portfolio.credentials.length > 0 ? (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {portfolio.credentials.map((cred) => (
                <li
                  key={cred.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-edge bg-bg px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink">{cred.title}</p>
                    <p className="text-[11px] text-ink3">
                      {cred.subjectKind} · Issued{' '}
                      {new Date(cred.issuedAt).toLocaleDateString(undefined, {
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                  </div>
                  {cred.verifyPath ? (
                    <a
                      href={cred.verifyPath}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-edge px-2 py-1 text-[11px] font-medium text-ink2 hover:text-ink"
                    >
                      Verify
                      <ExternalLink className="size-3" aria-hidden />
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      <p className="mt-3 text-center text-[length:var(--fs-2xs)] text-ink3">
        Shared with LinearBits · Updated{' '}
        {new Date(state.resume.updatedAt).toLocaleDateString(undefined, {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        })}
      </p>
    </article>
  );
}
