import {
  useEffect,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRightIcon,
  Building2Icon,
  ExternalLinkIcon,
  LinkedinIcon,
  type LucideIcon,
} from 'lucide-react';
import { jobSearchPath } from '@jobs/shell/market/marketPaths';
import type { CompanyProfile } from '@jobs/lib/types/jobTypes';
import { HoverCardPanel, useHoverCardController } from '@jobs/components/hover-card';
import { cn } from '@/lib/utils/cn';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import {
  loadCompanyProfile,
  peekCompanyProfile,
  shownCompanyProfile,
  subscribeCompanyProfile,
} from './companyProfileCache';
import './CompanyPopover.css';

function formatHQ(p: CompanyProfile): string {
  return [p.hqCity, p.hqRegion, p.hqCountry].filter(Boolean).join(', ');
}

/** "51-200" → "51–200 employees", "10000+" → "10,000+ employees"; other text as given. */
export function employeeLabel(range: string | undefined): string {
  const raw = (range ?? '').trim();
  if (!/^\d[\d,]*\s*(?:[-–]\s*\d[\d,]*|\+)?$/.test(raw)) return raw;
  const pretty = raw
    .replace(/\d[\d,]*/g, (n) => Number(n.replace(/,/g, '')).toLocaleString('en-US'))
    .replace(/\s*-\s*/, '–');
  return `${pretty} employees`;
}

function metaBits(p: CompanyProfile): string[] {
  return [p.industry, employeeLabel(p.employeeRange), formatHQ(p)].filter(Boolean);
}

/** Enrichment URLs come from third parties: only plain web links become anchors. */
function webHref(url: string | undefined): string | null {
  const raw = (url ?? '').trim();
  return /^https?:\/\//i.test(raw) ? raw : null;
}

function ExternalLinkItem({
  href,
  icon: Icon,
  children,
}: {
  href: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="company-popover__link">
      <Icon className="h-3 w-3" aria-hidden />
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function CompanyPopoverBody({
  boardId,
  fallbackName,
  fallbackLogoUrl,
  fallbackSlug,
  onFilterByCompany,
  rolesLink = true,
}: {
  boardId: string;
  fallbackName: string;
  fallbackLogoUrl?: string | undefined;
  fallbackSlug?: string | undefined;
  onFilterByCompany?: ((slug: string) => void) | undefined;
  /** Without a filter callback, link to the company's roles (off where the host already is that link). */
  rolesLink?: boolean;
}) {
  const runtime = useAppRuntime();
  const [, tick] = useState(0);
  useEffect(
    () => subscribeCompanyProfile(runtime, boardId, () => tick((n) => n + 1)),
    [runtime, boardId],
  );
  useEffect(() => {
    void loadCompanyProfile(runtime, boardId);
  }, [runtime, boardId]);

  const entry = peekCompanyProfile(runtime, boardId);
  const profile = shownCompanyProfile(entry);
  const errored = entry?.status === 'error';
  // No entry yet means the load effect has not run: still pending, not empty.
  const loading = !profile && !errored;
  const stillEnriching = !!profile && (!profile.resolved || profile.enrichmentStatus === 'pending');

  // Soft-poll while resolve/enrich is in flight so the first hover upgrades.
  // Pauses when the tab is hidden and caps total poll attempts.
  useEffect(() => {
    if (!stillEnriching) return;
    const MAX_POLL_ATTEMPTS = 15;
    let attempts = 0;
    let id: number | null = null;
    const stop = () => {
      if (id !== null) {
        window.clearInterval(id);
        id = null;
      }
    };
    const start = () => {
      if (id !== null || attempts >= MAX_POLL_ATTEMPTS) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      id = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        attempts += 1;
        void loadCompanyProfile(runtime, boardId);
        if (attempts >= MAX_POLL_ATTEMPTS) stop();
      }, 4_000);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };
    start();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      stop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [runtime, boardId, stillEnriching]);

  const name = profile?.name || fallbackName;
  const logoUrl = profile?.logoUrl || fallbackLogoUrl || '';
  const slug = profile?.slug || fallbackSlug || '';
  const meta = profile ? metaBits(profile) : [];
  const website = webHref(profile?.websiteUrl);
  const linkedin = webHref(profile?.linkedinUrl);
  const careers = webHref(profile?.careersUrl);

  return (
    <div className="company-popover">
      <div className="company-popover__header">
        <CompanyAvatar
          name={name}
          logoUrl={logoUrl}
          slug={slug}
          className="h-11 w-11"
          initialsClassName="text-base"
        />
        <div className="min-w-0 flex-1">
          <strong className="company-popover__name">{name}</strong>
          {meta.length > 0 ? (
            <span className="company-popover__meta">{meta.join(' · ')}</span>
          ) : loading ? (
            <span className="company-popover__muted">Loading company info…</span>
          ) : null}
        </div>
      </div>

      {profile?.shortDescription ? (
        <p className="company-popover__desc">{profile.shortDescription}</p>
      ) : null}

      {website || linkedin || careers ? (
        <div className="company-popover__links">
          {website ? (
            <ExternalLinkItem href={website} icon={ExternalLinkIcon}>
              Website
            </ExternalLinkItem>
          ) : null}
          {linkedin ? (
            <ExternalLinkItem href={linkedin} icon={LinkedinIcon}>
              LinkedIn
            </ExternalLinkItem>
          ) : null}
          {careers ? (
            <ExternalLinkItem href={careers} icon={Building2Icon}>
              Careers
            </ExternalLinkItem>
          ) : null}
        </div>
      ) : null}

      <div className="company-popover__footer">
        <span className="company-popover__count" aria-live="polite">
          {profile ? (
            `${profile.activeJobCount.toLocaleString()} open ${profile.activeJobCount === 1 ? 'role' : 'roles'}`
          ) : errored ? (
            'Couldn’t load company info'
          ) : (
            <span className="company-popover__skeleton" aria-hidden />
          )}
        </span>
        {onFilterByCompany && slug ? (
          <button
            tabIndex={0}
            type="button"
            className="company-popover__cta"
            onClick={() => onFilterByCompany(slug)}
          >
            View roles
          </button>
        ) : rolesLink && (slug || name) && profile && profile.activeJobCount > 0 ? (
          <Link to={jobSearchPath({ company: slug || name })} className="company-popover__cta">
            View roles
            <ArrowRightIcon className="h-3 w-3" aria-hidden />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Self-contained hover/pin trigger for a company avatar or name.
 * Click pins the card (and stops propagation so parent job-open handlers don't fire).
 */
export function CompanyHoverTrigger({
  companyId,
  companySlug,
  name,
  logoUrl,
  children,
  className,
  onFilterByCompany,
  /** When true, click does not pin (parent owns the click, e.g. featured rail filter). */
  hoverOnly = false,
}: {
  companyId: string;
  companySlug?: string;
  name: string;
  logoUrl?: string;
  children: ReactNode;
  className?: string;
  onFilterByCompany?: (slug: string) => void;
  hoverOnly?: boolean;
}) {
  const runtime = useAppRuntime();
  const { active, hoverOpen, hoverClose, holdOpen, focusOpen, pinToggle, close } =
    useHoverCardController();

  useEffect(() => {
    if (!active) return;
    void loadCompanyProfile(runtime, companyId);
  }, [runtime, active, companyId]);

  const onPointerOver = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === 'touch') return;
    hoverOpen(e.currentTarget, 'company', companyId);
  };
  const onPointerOut = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === 'touch') return;
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    hoverClose();
  };
  const onClick = (e: MouseEvent<HTMLSpanElement>) => {
    if (hoverOnly) return;
    e.preventDefault();
    e.stopPropagation();
    pinToggle(e.currentTarget, 'company', companyId);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (hoverOnly) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    pinToggle(e.currentTarget, 'company', companyId);
  };
  const onFocus = (e: FocusEvent<HTMLSpanElement>) => {
    if (hoverOnly) return;
    focusOpen(e.currentTarget, 'company', companyId);
  };
  const onBlur = () => {
    if (!hoverOnly) hoverClose();
  };

  return (
    <>
      <span
        className={cn('company-hover-trigger', className)}
        tabIndex={hoverOnly ? undefined : 0}
        data-entity="company"
        data-entity-key={companyId}
        aria-haspopup={hoverOnly ? undefined : 'dialog'}
        aria-expanded={hoverOnly ? undefined : active ? 'true' : 'false'}
        aria-label={hoverOnly ? undefined : `About ${name}`}
        onPointerOver={onPointerOver}
        onPointerOut={onPointerOut}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        {children}
      </span>
      {active ? (
        <HoverCardPanel
          active={active}
          onClose={close}
          onHoldOpen={holdOpen}
          onRelease={hoverClose}
          width={320}
          aria-label={`About ${name}`}
        >
          <CompanyPopoverBody
            boardId={companyId}
            fallbackName={name}
            fallbackLogoUrl={logoUrl}
            fallbackSlug={companySlug}
            onFilterByCompany={onFilterByCompany}
          />
        </HoverCardPanel>
      ) : null}
    </>
  );
}
