import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { pageTitle, useDocumentTitle } from '@/hooks/useDocumentTitle';
import { ResumeInsightLayer } from '@/shell/resume-insight/ResumeInsightLayer';
import { ResumeTemplate } from '../ResumeTemplate';
import { PublicResumeHeader } from './PublicResumeHeader';
import { fetchSharedResume, type SharedResume } from './resumeShareApi';
import { VerifiedPortfolio } from './VerifiedPortfolio';
import './publicResume.css';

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

  const name = state.resume?.mapping?.contact?.name?.trim();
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
  const { mapping, title, updatedAt, verifiedPortfolio } = state.resume;
  return (
    <article className="public-resume mx-auto w-full max-w-[56rem] px-3 py-6 sm:px-6 sm:py-10">
      <PublicResumeHeader name={name || title} contact={mapping.contact ?? {}} />
      <p className="mb-3 text-[length:var(--fs-xs)] text-ink3 print:hidden">
        Hover over or tap an underlined term to see what it is and what to ask about it.
      </p>
      <ResumeInsightLayer
        resume={mapping}
        audience="interviewer"
        eager
        className="public-resume__page overflow-hidden rounded-xl border border-edge bg-white shadow-theme-md"
      >
        <ResumeTemplate mapping={mapping} interactive />
      </ResumeInsightLayer>
      {verifiedPortfolio ? <VerifiedPortfolio portfolio={verifiedPortfolio} /> : null}
      <p className="mt-3 text-center text-[length:var(--fs-2xs)] text-ink3 print:hidden">
        Shared with LinearBits · Updated{' '}
        {new Date(updatedAt).toLocaleDateString(undefined, {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        })}
      </p>
    </article>
  );
}
