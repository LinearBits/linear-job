import { type MouseEvent, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRightIcon,
  BriefcaseBusinessIcon,
  CalendarCheck2Icon,
  FileTextIcon,
  KanbanSquareIcon,
  MailIcon,
  SearchIcon,
  UserPlusIcon,
  WandSparklesIcon,
} from 'lucide-react';
import { navigateToAppUrl } from '@/lib/navigation/appRoute';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { LandingShell } from '@/shell/landing/LandingShell';
import {
  LandingActivePlanPill,
  LandingLink,
  LandingSectionHeader,
} from '@/shell/landing/LandingPrimitives';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsCompanionSection } from './JobsCompanionSection';
import { JobsLiveFeedbackStage } from './JobsLiveFeedbackStage';

const CAPABILITIES = [
  {
    id: 'scout',
    title: 'Companies & Jobs',
    summary:
      'See which employers are hiring, watch the ones you want, and save roles from any careers page.',
    href: JOBS_PATHS.search,
    icon: SearchIcon,
  },
  {
    id: 'resumes',
    title: 'Résumé Studio & Parser',
    summary: 'Parse an existing PDF/DOCX résumé and tailor targeted versions cleanly per role.',
    href: JOBS_PATHS.resumes,
    icon: FileTextIcon,
  },
  {
    id: 'kits',
    title: 'Writing & Application Kits',
    summary:
      'Keep reusable form answers, tailored cover letters, and role-specific follow-up drafts.',
    href: JOBS_PATHS.applyCoverLetters,
    icon: MailIcon,
  },
  {
    id: 'pipeline',
    title: 'Pipeline, Inbox & CRM',
    summary:
      'Track every stage, follow-up due date, recruiter thread, and hiring contact in one place.',
    href: JOBS_PATHS.pipeline,
    icon: KanbanSquareIcon,
  },
  {
    id: 'interviews',
    title: 'Interviews & Mock Practice',
    summary: 'Schedule upcoming rounds, log round checklists, and practice inside Jobs.',
    href: JOBS_PATHS.interviews,
    icon: CalendarCheck2Icon,
  },
  {
    id: 'ai-apply',
    title: 'AI Apply & Browser Companion',
    summary:
      'Review strong role matches before submitting or queue applications within your controls.',
    href: JOBS_PATHS.applyAI,
    icon: WandSparklesIcon,
    proBadge: true,
  },
] as const;

export function JobsOverviewPage() {
  const navigate = useNavigate();
  const extensionOn = useFeatureFlag('jobs_extension');

  useEffect(() => {
    const previous = document.title;
    document.title = 'Linear Jobs — Career OS · LinearBits';
    return () => {
      document.title = previous;
    };
  }, []);

  const onNavigate = (href: string, event?: MouseEvent<HTMLAnchorElement>) => {
    if (event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
        return;
      }
      event.preventDefault();
    }
    if (
      href === JOBS_PATHS.home ||
      href.startsWith(`${JOBS_PATHS.home}/`) ||
      href.startsWith(`${JOBS_PATHS.home}?`) ||
      href.startsWith(`${JOBS_PATHS.home}#`)
    ) {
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
        ...(extensionOn ? [{ label: 'Chrome Extension', href: '#job-companion' }] : []),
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
                  <BriefcaseBusinessIcon className="size-3.5" aria-hidden="true" />
                  <span>Linear Jobs · Career OS</span>
                </p>
                <h1 id="jobs-hero-title" className="lb-hero-title">
                  Find the right role.{' '}
                  <span className="lb-hero-accent">Track every application.</span>
                </h1>
                <p className="lb-hero-lede">
                  See who is hiring, tailor résumés and cover letters to each job description,
                  manage your pipeline, and coordinate interviews from one workspace.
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
                        <ArrowRightIcon className="size-4" aria-hidden="true" />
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
                        tabIndex={0}
                        type="button"
                        onClick={() =>
                          openAuthDialog({
                            tab: 'signup',
                            source: 'jobs-overview-hero',
                          })
                        }
                        className="lb-btn lb-btn--primary"
                      >
                        <UserPlusIcon className="size-4" aria-hidden="true" />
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
                    Browse companies and save roles free. Sign in to sync your pipeline and enable
                    AI Apply.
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
                      <ArrowRightIcon
                        className="mt-0.5 size-3.5 shrink-0 text-foreground-lighter transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                        aria-hidden="true"
                      />
                    </LandingLink>
                  );
                })}
              </div>
            </div>
          </section>

          {extensionOn ? (
            <JobsCompanionSection signedIn={viewer.signedIn} onNavigate={onNavigate} />
          ) : null}

          {!viewer.loading && viewer.isPaidOrStaff ? (
            <LandingActivePlanPill isStaff={viewer.isStaff} onNavigate={onNavigate} />
          ) : null}
        </>
      )}
    </LandingShell>
  );
}
