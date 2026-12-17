import { type MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Brain,
  BriefcaseBusiness,
  CalendarCheck2,
  FileText,
  KanbanSquare,
  Mail,
  Search,
  UserPlus,
  WandSparkles,
} from 'lucide-react';
import { navigateToAppUrl } from '@/lib/navigation/appRoute';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { LandingShell } from '@/shell/landing/LandingShell';
import {
  LandingActivePlanPill,
  LandingLink,
  LandingSectionHeader,
} from '@/shell/landing/LandingPrimitives';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsLiveFeedbackStage } from './JobsLiveFeedbackStage';

const CAPABILITIES = [
  {
    id: 'scout',
    title: 'Scout & Company Radar',
    summary: 'Search engineering openings, watch target employers, and save roles from any career page.',
    href: JOBS_PATHS.search,
    icon: Search,
  },
  {
    id: 'resumes',
    title: 'Résumé Studio & Parser',
    summary: 'Parse an existing PDF/DOCX résumé and tailor targeted versions cleanly per role.',
    href: JOBS_PATHS.resumes,
    icon: FileText,
  },
  {
    id: 'kits',
    title: 'Writing & Application Kits',
    summary: 'Keep reusable form answers, tailored cover letters, and role-specific follow-up drafts.',
    href: JOBS_PATHS.applyCoverLetters,
    icon: Mail,
  },
  {
    id: 'pipeline',
    title: 'Pipeline, Inbox & CRM',
    summary: 'Track every stage, follow-up due date, recruiter thread, and hiring contact in one place.',
    href: JOBS_PATHS.pipeline,
    icon: KanbanSquare,
  },
  {
    id: 'interviews',
    title: 'Interviews & Prep Bridge',
    summary: 'Schedule upcoming rounds and jump straight into matching LinearBits Learn problems.',
    href: JOBS_PATHS.interviews,
    icon: CalendarCheck2,
  },
  {
    id: 'ai-apply',
    title: 'AI Apply & Browser Companion',
    summary: 'Review strong role matches before submitting or queue applications within your controls.',
    href: JOBS_PATHS.applyAI,
    icon: WandSparkles,
    proBadge: true,
  },
] as const;

export function JobsOverviewPage() {
  const navigate = useNavigate();

  const onNavigate = (href: string, event?: MouseEvent<HTMLAnchorElement>) => {
    if (event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
        return;
      }
      event.preventDefault();
    }
    if (href === JOBS_PATHS.home || href.startsWith(`${JOBS_PATHS.home}/`)) {
      void navigate(href);
    } else {
      navigateToAppUrl(href);
    }
  };

  return (
    <LandingShell
      level={2}
      pillar="jobs"
      crumbs={[{ label: 'LinearBits', href: '/' }, { label: 'Linear Jobs' }]}
      subNav={[
        { label: 'Overview', href: JOBS_PATHS.overview, active: true },
        { label: 'Find Jobs', href: JOBS_PATHS.search },
        { label: 'Résumés', href: JOBS_PATHS.resumes },
        { label: 'Pipeline', href: JOBS_PATHS.pipeline },
        { label: 'AI Apply', href: JOBS_PATHS.applyAI },
      ]}
      onNavigate={onNavigate}
      testId="jobs-overview-page"
    >
      {(viewer) => (
        <>
          <section className="lb-band lb-band--hero" aria-labelledby="jobs-hero-title">
            <div className="lb-landing__container lb-hero-grid">
              <div>
                <p className="lb-eyebrow">
                  <BriefcaseBusiness className="size-3.5" aria-hidden="true" />
                  <span>Linear Jobs · Career OS</span>
                </p>
                <h1 id="jobs-hero-title" className="lb-hero-title">
                  Find the right role.{' '}
                  <span className="lb-hero-accent">Track every application.</span>
                </h1>
                <p className="lb-hero-lede">
                  Capture openings from Company Radar, tailor résumés and cover letters to each job
                  description, manage your pipeline, and link interviews straight to LinearBits
                  Learn.
                </p>

                <div className="lb-hero-actions">
                  {viewer.loading ? (
                    <span className="lb-header__skeleton h-10 w-40" aria-hidden="true" />
                  ) : viewer.signedIn ? (
                    <>
                      <LandingLink
                        href={JOBS_PATHS.home}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--primary"
                      >
                        <span>Open Jobs Cockpit</span>
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </LandingLink>
                      <LandingLink
                        href={JOBS_PATHS.search}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--ghost"
                      >
                        Search open roles
                      </LandingLink>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          openAuthDialog({
                            tab: 'signup',
                            source: 'jobs-overview-hero',
                          })
                        }
                        className="lb-btn lb-btn--primary"
                      >
                        <UserPlus className="size-4" aria-hidden="true" />
                        <span>Create a free account</span>
                      </button>
                      <LandingLink
                        href={JOBS_PATHS.search}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--ghost"
                      >
                        Browse open roles
                      </LandingLink>
                    </>
                  )}
                </div>

                {!viewer.loading && !viewer.signedIn && (
                  <p className="lb-hero-fine">
                    Explore Company Radar and capture roles free. Sign in to sync your pipeline and
                    enable AI Apply.
                  </p>
                )}
              </div>

              <JobsLiveFeedbackStage signedIn={viewer.signedIn} onNavigate={onNavigate} />
            </div>
          </section>

          <section className="lb-band lb-band--surface" aria-labelledby="jobs-capabilities-title">
            <div className="lb-landing__container">
              <LandingSectionHeader
                titleId="jobs-capabilities-title"
                eyebrow="Everything in Linear Jobs"
                title="From first saved role to signed offer"
                subtitle="Six tightly connected tools built for engineering job searches—without spreadsheets or scattered tabs."
              />

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {CAPABILITIES.map((cap) => {
                  const Icon = cap.icon;
                  const showPro = 'proBadge' in cap && cap.proBadge && !viewer.isPaidOrStaff;
                  return (
                    <LandingLink
                      key={cap.id}
                      href={cap.href}
                      onNavigate={onNavigate}
                      className="lb-card lb-card--interactive group flex items-start gap-3 p-4"
                    >
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-default bg-surface-75 text-accent">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-foreground group-hover:text-accent">
                            {cap.title}
                          </h3>
                          {showPro && (
                            <span className="rounded-full border border-border-default bg-surface-75 px-1.5 py-0.5 text-[10px] font-semibold text-foreground-light">
                              Pro
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-foreground-light">
                          {cap.summary}
                        </p>
                      </div>
                      <ArrowRight
                        className="mt-0.5 size-3.5 shrink-0 text-foreground-lighter transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                        aria-hidden="true"
                      />
                    </LandingLink>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="lb-band" aria-labelledby="jobs-learn-bridge-title">
            <div className="lb-landing__container">
              <div className="lb-card flex flex-wrap items-center justify-between gap-5 p-6">
                <div className="flex items-start gap-3.5 max-w-2xl">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border-brand bg-surface-75 text-accent">
                    <Brain className="size-5" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="lb-eyebrow mb-1">Connected to LinearBits Learn</p>
                    <h2 id="jobs-learn-bridge-title" className="text-lg font-bold text-foreground">
                      Turn every interview invite into a targeted study plan
                    </h2>
                    <p className="mt-1 text-sm text-foreground-light">
                      Your LinearBits account links your target roles directly to Memory Rooms,
                      algorithm animations, and company prep tracks so you walk into each round
                      sharp.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <LandingLink
                    href={viewer.signedIn ? '/learn' : '/home'}
                    onNavigate={onNavigate}
                    className="lb-btn lb-btn--ghost"
                  >
                    {viewer.signedIn ? 'Open My Learning' : 'Explore Learn'}
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </LandingLink>
                </div>
              </div>
            </div>
          </section>

          {!viewer.loading && viewer.isPaidOrStaff ? (
            <LandingActivePlanPill isStaff={viewer.isStaff} onNavigate={onNavigate} />
          ) : null}
        </>
      )}
    </LandingShell>
  );
}
