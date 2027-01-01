import { lazy, Suspense, type MouseEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRightIcon,
  CalendarCheck2Icon,
  CheckCircle2Icon,
  FileTextIcon,
  KanbanSquareIcon,
  MailIcon,
  SearchIcon,
  ShieldCheckIcon,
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
import nessHeroArt from './art/hero-ness.webp';
import type { JobsHeroGateId } from './JobsAiApplyFlowCanvas';
import { JobsAiApplyShowcase } from './JobsAiApplyShowcase';
import { JobsCompanionSection } from './JobsCompanionSection';
import { JobsFeatureGallery } from './JobsFeatureGallery';
import './jobs-overview.css';

const LazyJobsAiApplyFlowCanvas = lazy(() =>
  Promise.all([import('@xyflow/react/dist/style.css'), import('./JobsAiApplyFlowCanvas')]).then(
    ([, m]) => ({ default: m.JobsAiApplyFlowCanvas }),
  ),
);

const HERO_GATES: readonly {
  readonly id: JobsHeroGateId;
  readonly label: string;
  readonly tone: 'emerald' | 'sky' | 'violet';
  readonly caption: string;
}[] = [
  {
    id: 'preflight',
    label: 'Preflight scan',
    tone: 'emerald',
    caption:
      'Every queued role verifies your pinned résumé digest, posting freshness (<30d), and apply inbox before starting.',
  },
  {
    id: 'approval',
    label: 'Human approval gate',
    tone: 'violet',
    caption: 'New AI-drafted answers and cover letters pause at Needs You until you approve.',
  },
  {
    id: 'receipts',
    label: 'Paced ATS receipts',
    tone: 'sky',
    caption:
      'Runs space themselves across employers to respect site limits and store a SHA-256 submission receipt for every send.',
  },
];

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
  const [activeGate, setActiveGate] = useState<JobsHeroGateId>('approval');

  const gate = HERO_GATES.find((item) => item.id === activeGate) ?? HERO_GATES[0]!;

  useEffect(() => {
    const title = 'Linear Jobs — AI Apply & Career OS · LinearBits';
    const description =
      'Pick target engineering roles, tailor your résumé cleanly, review every AI-drafted answer before submission, and track follow-ups and interviews in one workspace.';
    const previousTitle = document.title;
    document.title = title;
    const prevMeta = new Map<string, string | null>();
    const setMeta = (selector: string, attr: string, value: string) => {
      const el = document.querySelector(selector);
      if (!el) return;
      prevMeta.set(selector, el.getAttribute(attr));
      el.setAttribute(attr, value);
    };
    setMeta('meta[name="description"]', 'content', description);
    setMeta('meta[property="og:title"]', 'content', title);
    setMeta('meta[property="og:description"]', 'content', description);
    setMeta('meta[name="twitter:title"]', 'content', title);
    setMeta('meta[name="twitter:description"]', 'content', description);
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
      subNav={[
        { label: 'Overview', href: JOBS_PATHS.overview, active: true },
        { label: 'Find Roles', href: JOBS_PATHS.search },
        { label: 'Résumés', href: JOBS_PATHS.resumes },
        { label: 'Pipeline', href: JOBS_PATHS.pipeline },
        ...(extensionOn ? [{ label: 'Chrome Extension', href: '#job-companion' }] : []),
        { label: 'AI Apply', href: JOBS_PATHS.applyAI },
      ]}
      onNavigate={onNavigate}
      testId="jobs-overview-page"
    >
      {(viewer) => (
        <div className="jobs-site">
          <section className="jobs-site-hero" aria-labelledby="jobs-hero-title">
            <div className="jobs-site-hero__grid-bg" aria-hidden="true" />
            <div className="lb-landing__container jobs-site-hero__layout">
              <div>
                <p className="jobs-site-hero__kicker">
                  <WandSparklesIcon className="size-3.5" aria-hidden="true" />
                  <span>Linear Jobs · Human-in-the-Loop AI Apply</span>
                </p>
                <h1 id="jobs-hero-title" className="jobs-site-hero__title">
                  AI Apply that waits for your approval. Track every role to offer.
                </h1>
                <p className="lb-hero-lede">
                  Pick target engineering roles, tailor your résumé cleanly, review every drafted
                  answer before submission, and manage follow-ups, recruiter mail, and interviews in
                  one workspace.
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
                        <span>Open Jobs</span>
                        <ArrowRightIcon className="size-4" aria-hidden="true" />
                      </LandingLink>
                      <LandingLink
                        href={JOBS_PATHS.applyAI}
                        onNavigate={onNavigate}
                        className="lb-btn lb-btn--ghost"
                      >
                        Open AI Apply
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
                        Browse companies
                      </LandingLink>
                    </>
                  )}
                </div>

                {!viewer.loading && !viewer.signedIn && (
                  <p className="lb-hero-fine">
                    Browse companies and save roles free. Sign in to sync your pipeline and AI
                    Apply.
                  </p>
                )}

                <dl className="jobs-site-hero__trust">
                  <div className="jobs-site-hero__trust-item">
                    <dt className="jobs-site-hero__trust-dt">Selection</dt>
                    <dd className="jobs-site-hero__trust-dd">You pick every single job</dd>
                  </div>
                  <div className="jobs-site-hero__trust-item">
                    <dt className="jobs-site-hero__trust-dt">Guardrails</dt>
                    <dd className="jobs-site-hero__trust-dd">Review gate &amp; CAPTCHA pause</dd>
                  </div>
                  <div className="jobs-site-hero__trust-item">
                    <dt className="jobs-site-hero__trust-dt">ATS Coverage</dt>
                    <dd className="jobs-site-hero__trust-dd">26+ boards &amp; Chrome runner</dd>
                  </div>
                  <div className="jobs-site-hero__trust-item">
                    <dt className="jobs-site-hero__trust-dt">Proof</dt>
                    <dd className="jobs-site-hero__trust-dd">
                      SHA-256 receipts &amp; credit refund
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="jobs-hero-stage">
                <div className="jobs-hero-stage__frame">
                  <img
                    src={nessHeroArt}
                    alt="Illustrated guide leaning over the interactive Linear Jobs AI Apply canvas"
                    width={370}
                    height={543}
                    fetchPriority="high"
                    decoding="async"
                    className="jobs-hero-stage__character"
                  />
                  <figure className="jobs-plate jobs-plate--canvas m-0">
                    <div className="jobs-plate__canvas">
                      <Suspense
                        fallback={
                          <div className="jobs-flow-fallback" role="status">
                            Loading AI Apply canvas…
                          </div>
                        }
                      >
                        <LazyJobsAiApplyFlowCanvas
                          activeGate={activeGate}
                          onSelectGate={setActiveGate}
                        />
                      </Suspense>
                    </div>
                    <figcaption className="jobs-plate__bar">
                      <div
                        className="jobs-gate-pills"
                        role="group"
                        aria-label="AI Apply safety stages"
                      >
                        {HERO_GATES.map((item) => (
                          <button
                            key={item.id}
                            tabIndex={0}
                            type="button"
                            aria-pressed={activeGate === item.id}
                            data-tone={item.tone}
                            onClick={() => setActiveGate(item.id)}
                            className="jobs-gate-pill"
                          >
                            {item.id === 'preflight' ? (
                              <CheckCircle2Icon className="size-3.5" aria-hidden="true" />
                            ) : item.id === 'approval' ? (
                              <ShieldCheckIcon className="size-3.5" aria-hidden="true" />
                            ) : (
                              <WandSparklesIcon className="size-3.5" aria-hidden="true" />
                            )}
                            <span>{item.label}</span>
                          </button>
                        ))}
                      </div>
                      <p className="m-0 w-full text-xs leading-relaxed text-foreground-light">
                        {gate.caption}
                      </p>
                    </figcaption>
                  </figure>
                </div>
              </div>
            </div>
          </section>

          <JobsAiApplyShowcase signedIn={viewer.signedIn} onNavigate={onNavigate} />

          <JobsFeatureGallery onNavigate={onNavigate} />

          {extensionOn ? (
            <JobsCompanionSection signedIn={viewer.signedIn} onNavigate={onNavigate} />
          ) : null}

          <section className="lb-band" aria-labelledby="jobs-capabilities-title">
            <div className="lb-landing__container">
              <LandingSectionHeader
                titleId="jobs-capabilities-title"
                eyebrow="Everything in Linear Jobs"
                title="From first saved role to signed offer"
                subtitle="Six tightly connected tools built for engineering job searches—without spreadsheets or scattered tabs."
              />

              <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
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
                      <span className="lb-tint-icon--sky grid size-9 shrink-0 place-items-center rounded-lg border">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-foreground group-hover:text-accent">
                            {cap.title}
                          </h3>
                          {showPro && (
                            <span className="rounded-full border border-border-default bg-surface-75 px-1.5 py-0.5 text-xs font-semibold text-foreground-light">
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

          {!viewer.loading && viewer.isPaidOrStaff ? (
            <LandingActivePlanPill
              isStaff={viewer.isStaff}
              pillar="jobs"
              onNavigate={onNavigate}
            />
          ) : !viewer.loading && !viewer.signedIn ? (
            <section
              className="lb-band lb-band--tight lb-band--surface"
              aria-labelledby="jobs-cta-title"
            >
              <div className="lb-landing__container">
                <div className="lb-card lb-cta-band flex flex-wrap items-center justify-between gap-5 p-6 sm:p-8">
                  <div className="max-w-xl">
                    <h2
                      id="jobs-cta-title"
                      className="text-2xl font-bold tracking-tight text-foreground"
                    >
                      Run your job search with calmer precision
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed text-foreground-light">
                      Start free with the employer directory, Résumé Studio, pipeline tracker, and
                      five browser AI Apply trial runs—upgrade when you want full monthly credits.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() =>
                        openAuthDialog({
                          tab: 'signup',
                          source: 'jobs-overview-final',
                        })
                      }
                      className="lb-btn lb-btn--primary"
                    >
                      <span>Get started free</span>
                      <ArrowRightIcon className="size-4" aria-hidden="true" />
                    </button>
                    <LandingLink
                      href={JOBS_PATHS.search}
                      onNavigate={onNavigate}
                      className="lb-btn lb-btn--ghost"
                    >
                      Explore open roles
                    </LandingLink>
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
