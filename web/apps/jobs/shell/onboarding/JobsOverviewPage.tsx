import { type MouseEvent, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRightIcon,
  BriefcaseBusinessIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  DollarSignIcon,
  FileTextIcon,
  KanbanIcon,
  MessageSquareTextIcon,
  SearchIcon,
  SparklesIcon,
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
import { JobsWorkflowPreview } from './JobsWorkflowPreview';
import './jobs-overview.css';

const SUITE_CAPABILITIES = [
  {
    title: 'Companies & Jobs',
    description:
      'Search indexed engineering boards with sponsorship data, remote policy, pay bands, and duplicate detection.',
    href: JOBS_PATHS.search,
    icon: SearchIcon,
    tint: 'lb-tint-icon--sky',
  },
  {
    title: 'Résumé Studio & Parser',
    description:
      'Import PDF or DOCX, inspect keyword diffs against each role, and keep tailored versions synced.',
    href: JOBS_PATHS.resumes,
    icon: FileTextIcon,
    tint: 'lb-tint-icon--emerald',
  },
  {
    title: 'AI Apply & Answer Vault',
    description:
      'Preflight attachment checks, board-safe pacing, OTP inbox reads, and human approval before submit.',
    href: JOBS_PATHS.applyAI,
    icon: SparklesIcon,
    tint: 'lb-tint-icon--violet',
  },
  {
    title: 'Pipeline & Recruiter Inbox',
    description:
      'Keep stages, follow-up due dates, recruiter emails, and role notes tied to one application record.',
    href: JOBS_PATHS.pipeline,
    icon: KanbanIcon,
    tint: 'lb-tint-icon--amber',
  },
  {
    title: 'Interviews & Mock Prep',
    description:
      'Rehearse system design and behavioral loops against the saved role description and scorecard.',
    href: JOBS_PATHS.mockInterviews,
    icon: MessageSquareTextIcon,
    tint: 'lb-tint-icon--emerald',
  },
  {
    title: 'Salaries & Search Logs',
    description:
      'Compare base and equity bands by role and export clean weekly work-search logs in one click.',
    href: JOBS_PATHS.salaries,
    icon: DollarSignIcon,
    tint: 'lb-tint-icon--sky',
  },
] as const;

export function JobsOverviewPage() {
  const navigate = useNavigate();
  const extensionEnabled = useFeatureFlag('jobs_extension');

  useEffect(() => {
    const title = 'Linear Jobs — AI Apply & Career Workspace · LinearBits';
    const description =
      'Search engineering roles, tailor résumés cleanly, track interviews, and run approval-gated AI Apply in one workspace.';
    const previousTitle = document.title;
    document.title = title;
    const prevMeta = new Map<string, string | null>();
    const setMeta = (selector: string, next: string) => {
      const el = document.querySelector(selector);
      if (!el) return;
      prevMeta.set(selector, el.getAttribute('content'));
      el.setAttribute('content', next);
    };
    setMeta('meta[name="description"]', description);
    setMeta('meta[property="og:title"]', title);
    setMeta('meta[property="og:description"]', description);
    setMeta('meta[name="twitter:title"]', title);
    setMeta('meta[name="twitter:description"]', description);
    const canonical = document.querySelector('link[rel="canonical"]');
    const prevCanonical = canonical?.getAttribute('href') ?? null;
    if (canonical && typeof window !== 'undefined') {
      canonical.setAttribute('href', `${window.location.origin}${window.location.pathname}`);
    }
    return () => {
      document.title = previousTitle;
      for (const [selector, prev] of prevMeta) {
        const el = document.querySelector(selector);
        if (!el) continue;
        if (prev === null) el.removeAttribute('content');
        else el.setAttribute('content', prev);
      }
      if (canonical && prevCanonical !== null) {
        canonical.setAttribute('href', prevCanonical);
      }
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
      crumbs={[{ label: 'LinearBits', href: '/company' }, { label: 'Linear Jobs' }]}
      onNavigate={onNavigate}
      testId="jobs-overview-page"
    >
      {(viewer) => (
        <div className="jobs-site">
          <section className="jobs-site-hero" aria-labelledby="jobs-hero-title">
            <div className="lb-landing__container jobs-site-hero__layout">
              <div>
                <p className="jobs-site-hero__label">
                  <BriefcaseBusinessIcon className="size-3.5" aria-hidden="true" />
                  <span>Linear Jobs</span>
                </p>
                <h1 id="jobs-hero-title" className="jobs-site-hero__title">
                  Apply faster. Approve every step.
                </h1>
                <p className="jobs-site-hero__lede">
                  Tailor your résumé to engineering roles, track recruiter email and interviews, and
                  run AI Apply—paused whenever a question needs your review.
                </p>

                <div className="lb-hero-actions">
                  {viewer.loading ? (
                    <span className="lb-header__skeleton h-10 w-44" aria-hidden="true" />
                  ) : viewer.signedIn ? (
                    <>
                      <LandingLink
                        href={JOBS_PATHS.pipeline}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--primary"
                      >
                        <span>Open Pipeline</span>
                        <ArrowRightIcon className="size-4" aria-hidden="true" />
                      </LandingLink>
                      <LandingLink
                        href={JOBS_PATHS.search}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--ghost"
                      >
                        Browse companies
                      </LandingLink>
                    </>
                  ) : (
                    <>
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() =>
                          openAuthDialog({ tab: 'signup', source: 'jobs-overview-hero' })
                        }
                        className="lb-btn lb-btn--primary"
                      >
                        <span>Create a free account</span>
                        <ArrowRightIcon className="size-4" aria-hidden="true" />
                      </button>
                      <LandingLink
                        href={JOBS_PATHS.search}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--ghost"
                      >
                        Browse companies
                      </LandingLink>
                    </>
                  )}
                </div>

                <ul className="jobs-site-hero__facts">
                  <li>Human-approved drafts</li>
                  <li>26+ ATS boards</li>
                  <li>SHA-256 apply receipts</li>
                </ul>
              </div>

              <JobsWorkflowPreview signedIn={viewer.signedIn} onNavigate={onNavigate} />
            </div>
          </section>

          <section className="jobs-band jobs-band--surface" aria-labelledby="jobs-suite-title">
            <div className="lb-landing__container space-y-6">
              <LandingSectionHeader
                titleId="jobs-suite-title"
                title="One workspace from search to offer"
                subtitle="Every tool shares your candidate profile, tailored résumés, and application history—without spreadsheets."
                action={
                  <LandingLink
                    href={JOBS_PATHS.resumes}
                    onNavigate={onNavigate}
                    className="jobs-inline-link"
                  >
                    <span>Open Résumé Studio</span>
                    <ChevronRightIcon className="size-4" aria-hidden="true" />
                  </LandingLink>
                }
              />

              <div className="jobs-suite-grid">
                {SUITE_CAPABILITIES.map((item) => {
                  const Icon = item.icon;
                  return (
                    <LandingLink
                      key={item.title}
                      href={item.href}
                      onNavigate={(href: string, event?: MouseEvent<HTMLAnchorElement>) =>
                        onNavigate(href, event)
                      }
                      className="jobs-suite-cell group"
                    >
                      <div className="space-y-3">
                        <span
                          className={`grid size-9 place-items-center rounded-lg border ${item.tint}`}
                          aria-hidden="true"
                        >
                          <Icon className="size-4" />
                        </span>
                        <div>
                          <h3 className="text-base font-semibold text-foreground">{item.title}</h3>
                          <p className="mt-1 text-sm leading-relaxed text-foreground-light">
                            {item.description}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent">
                        <span>Explore</span>
                        <ChevronRightIcon
                          className="size-3.5 transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </span>
                    </LandingLink>
                  );
                })}
              </div>
            </div>
          </section>

          {extensionEnabled ? (
            <JobsCompanionSection signedIn={viewer.signedIn} onNavigate={onNavigate} />
          ) : null}

          {!viewer.loading && viewer.isPaidOrStaff ? (
            <LandingActivePlanPill isStaff={viewer.isStaff} pillar="jobs" onNavigate={onNavigate} />
          ) : !viewer.loading ? (
            <section
              className="jobs-band jobs-band--tight jobs-band--surface"
              aria-labelledby="jobs-cta-title"
            >
              <div className="lb-landing__container">
                <div className="jobs-cta-band">
                  <div className="min-w-0 max-w-xl">
                    <h2 id="jobs-cta-title" className="jobs-section-title">
                      {viewer.signedIn
                        ? 'Continue your search in Linear Jobs'
                        : 'Start tracking applications free'}
                    </h2>
                    <p className="jobs-section-sub">
                      {viewer.signedIn
                        ? 'Pick up saved companies, tailored résumés, and pending interviews in your pipeline.'
                        : 'Browse companies and save roles free. Create an account to tailor résumés and enable AI Apply.'}
                    </p>
                  </div>
                  <div className="jobs-cta-band__actions flex flex-wrap gap-2.5">
                    {viewer.signedIn ? (
                      <LandingLink
                        href={JOBS_PATHS.pipeline}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--primary"
                      >
                        <CalendarClockIcon className="size-4" aria-hidden="true" />
                        <span>Open Pipeline</span>
                      </LandingLink>
                    ) : (
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() =>
                          openAuthDialog({ tab: 'signup', source: 'jobs-overview-cta' })
                        }
                        className="lb-btn lb-btn--primary"
                      >
                        <span>Create a free account</span>
                        <ArrowRightIcon className="size-4" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => navigateToAppUrl(JOBS_PATHS.search)}
                      className="lb-btn lb-btn--ghost"
                    >
                      Browse companies
                    </button>
                  </div>
                </div>
              </div>
            </section>
          ) : null}
        </div>
      )}
    </LandingShell>
  );
}
