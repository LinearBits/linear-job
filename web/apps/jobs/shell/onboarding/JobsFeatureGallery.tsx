import { ArrowRightIcon, CheckIcon, FileTextIcon, KanbanSquareIcon } from 'lucide-react';
import { LandingLink, LandingSectionHeader } from '@/shell/landing/LandingPrimitives';
import type { LandingNavigate } from '@/shell/landing/landingNav';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import pipelineInterviewsArt from './art/jobs-pipeline-interviews.webp';
import resumeStudioArt from './art/jobs-resume-studio.webp';

const RESUME_STUDIO_POINTS = [
  'Upload PDF or DOCX once—switch seamlessly between your original file and a structured live editor.',
  'Hover any skill or framework on the page for Tech Encyclopedia depth and interview questions without AI calls.',
  'Tailor per role with cached Instant 0-tok, Lean Delta, or Full RAG diffs and revert any bullet in place.',
] as const;

const PIPELINE_POINTS = [
  'Dedicated apply address (<you>@careers.linearbits.com) receives recruiter mail and reads ATS verification codes.',
  'Automatic follow-up cadences, 3-day snoozes, outreach logs, and US work-search logs synced across devices.',
  'Compare multiple offers side by side and launch Mock Interviews linked straight to your Learn prep calendar.',
] as const;

export function JobsFeatureGallery({ onNavigate }: { readonly onNavigate: LandingNavigate }) {
  return (
    <section className="lb-band" aria-labelledby="jobs-visual-gallery-title">
      <div className="lb-landing__container space-y-12">
        <LandingSectionHeader
          titleId="jobs-visual-gallery-title"
          eyebrow="Designed for every stage of the search"
          title="Tailor résumés cleanly, capture recruiter mail, and rehearse interviews"
          subtitle="Every workspace inside Linear Jobs shares one candidate profile, one set of tailored variants, and one live application record—no copy-pasting across spreadsheets."
        />

        {/* Spread 1: Résumé Studio & Intelligent Parser (Copy Left · Big Plate Right) */}
        <article className="jobs-spread jobs-spread--reverse">
          <div className="space-y-4">
            <p className="lb-tint-pill lb-tint-pill--sky">
              <FileTextIcon className="size-3.5" aria-hidden="true" />
              <span>Résumé Studio</span>
            </p>
            <h3 className="text-2xl font-bold tracking-tight text-foreground text-balance">
              One master résumé. Sharp tailored variants for every role.
            </h3>
            <p className="text-sm leading-relaxed text-foreground-light text-pretty">
              Parse an existing PDF or start from 19 engineering blueprints. Compare every tailored
              bullet inline, check unbacked skills against the job description, and export crisp PDF
              or Word files.
            </p>
            <ul className="space-y-2.5 text-sm text-foreground-light">
              {RESUME_STUDIO_POINTS.map((point) => (
                <li key={point} className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-border-brand bg-surface-75 text-accent">
                    <CheckIcon className="size-3" aria-hidden="true" />
                  </span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-sm font-semibold">
              <LandingLink
                href={JOBS_PATHS.resumes}
                onNavigate={onNavigate}
                className="inline-flex items-center gap-1.5 text-accent hover:underline"
              >
                <span>Open Résumé Studio</span>
                <ArrowRightIcon className="size-4" aria-hidden="true" />
              </LandingLink>
              <LandingLink
                href={JOBS_PATHS.applyCoverLetters}
                onNavigate={onNavigate}
                className="inline-flex items-center gap-1.5 text-foreground-light hover:text-foreground"
              >
                <span>Writing &amp; Application Kits</span>
                <ArrowRightIcon className="size-4" aria-hidden="true" />
              </LandingLink>
            </div>
          </div>

          <figure className="jobs-plate m-0">
            <div className="jobs-plate__media">
              <img
                src={resumeStudioArt}
                alt="Résumé Studio visual showing a parsed porcelain résumé sheet scanned by sky-blue calibration beams, floating emerald tailored bullet diffs, a radial ATS match dial, and color-coded role variant folios"
                width={1440}
                height={810}
                loading="lazy"
                decoding="async"
                className="jobs-plate__img"
              />
            </div>
            <figcaption className="jobs-plate__bar">
              <span className="text-xs font-semibold text-foreground">
                PDF/DOCX parser · Live bullet diffs · 19 role starters
              </span>
              <span className="lb-tint-pill lb-tint-pill--emerald">Instant 0-tok cache</span>
            </figcaption>
          </figure>
        </article>

        {/* Spread 2: Pipeline, Apply Inbox, Follow-ups & Mock Interviews (Big Plate Left · Copy Right) */}
        <article className="jobs-spread">
          <figure className="jobs-plate m-0">
            <div className="jobs-plate__media">
              <img
                src={pipelineInterviewsArt}
                alt="Career pipeline visual showing four frosted-glass stages from Saved to Offer, a floating Apply Inbox reading verification keys, an interview whiteboard and follow-up chime, and balanced offer comparison scales"
                width={1440}
                height={810}
                loading="lazy"
                decoding="async"
                className="jobs-plate__img"
              />
            </div>
            <figcaption className="jobs-plate__bar">
              <span className="text-xs font-semibold text-foreground">
                Pipeline · Apply Inbox OTP · Mock Interviews · Offer math
              </span>
              <span className="lb-tint-pill lb-tint-pill--sky">Real-time sync</span>
            </figcaption>
          </figure>

          <div className="space-y-4">
            <p className="lb-tint-pill lb-tint-pill--emerald">
              <KanbanSquareIcon className="size-3.5" aria-hidden="true" />
              <span>Pipeline, Inbox &amp; Interviews</span>
            </p>
            <h3 className="text-2xl font-bold tracking-tight text-foreground text-balance">
              Never drop a recruiter thread, follow-up, or final-round loop
            </h3>
            <p className="text-sm leading-relaxed text-foreground-light text-pretty">
              Track every saved role, applied timestamp, recruiter contact, and interview round in
              one table or board—with a dedicated inbox and offer comparator ready when replies
              land.
            </p>
            <ul className="space-y-2.5 text-sm text-foreground-light">
              {PIPELINE_POINTS.map((point) => (
                <li key={point} className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-border-brand bg-surface-75 text-accent">
                    <CheckIcon className="size-3" aria-hidden="true" />
                  </span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-sm font-semibold">
              <LandingLink
                href={JOBS_PATHS.pipeline}
                onNavigate={onNavigate}
                className="inline-flex items-center gap-1.5 text-accent hover:underline"
              >
                <span>Open Pipeline</span>
                <ArrowRightIcon className="size-4" aria-hidden="true" />
              </LandingLink>
              <LandingLink
                href={JOBS_PATHS.interviews}
                onNavigate={onNavigate}
                className="inline-flex items-center gap-1.5 text-foreground-light hover:text-foreground"
              >
                <span>Interviews &amp; Mock Practice</span>
                <ArrowRightIcon className="size-4" aria-hidden="true" />
              </LandingLink>
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}
