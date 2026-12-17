import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell,
  BellOff,
  Columns3,
  Eye,
  EyeOff,
  Globe2,
  GraduationCap,
  MessagesSquare,
  Pin,
  PinOff,
  Sparkles,
  Star,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { CompanyPopoverBody } from '@jobs/shell/jobs/company/CompanyPopover';
import { jobSearchPath } from '@jobs/shell/market/marketPaths';
import { trackMarket } from '@jobs/shell/market/marketAnalytics';
import { CompanyLogo, formatCount, formatShare } from '@jobs/shell/market/marketUi';
import { roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import type { DirectoryCompany } from './companyDirectoryApi';
import { companyPrepHref } from './companyPrep';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';
import { useJobsStudioStore } from '@jobs/shell/studio/studioStore';
import { MenuItem, MenuLabel, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { COMPARE_LIMIT } from './CompareCompanies';
import './companies.css';

/** Counts a profile view once per opening of the About popover. */
function ProfileOnOpen({ children }: { children: ReactNode }) {
  useEffect(() => {
    trackMarket('company_profile');
  }, []);
  return <div className="max-h-[min(28rem,70vh)] overflow-y-auto p-3">{children}</div>;
}

/** Below this share of remote roles a "remote" note would mislead. */
const REMOTE_NOTE_SHARE = 0.25;

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
/** A quiet icon button for the card footer (star, About). */
const QUIET_BTN = cn(
  'inline-flex h-7 shrink-0 items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
  FOCUS,
);

/**
 * One employer as a flat card: logo, name and open-role count, one meta line
 * (this week's new roles, the remote share), what it hires for, and a quiet
 * footer. The whole card opens its roles in search (a stretched link on the
 * name); the footer controls sit above that link.
 */
export function CompanyCard({
  company,
  role,
  starred = false,
  onToggleStar,
  comparing = false,
  compareFull = false,
  onToggleCompare,
  watching = false,
  onToggleWatch,
  hiddenFromSearch = false,
  onToggleHidden,
}: {
  company: DirectoryCompany;
  role: RoleCategory | null;
  starred?: boolean;
  onToggleStar?: (slug: string) => void;
  /** In the compare tray. */
  comparing?: boolean;
  /** The tray already holds its limit (and not this company). */
  compareFull?: boolean;
  onToggleCompare?: (company: DirectoryCompany) => void;
  /** New-role alerts are on for this company (signed in only). */
  watching?: boolean;
  onToggleWatch?: ((company: DirectoryCompany) => void) | undefined;
  /** Its roles are hidden from Find jobs. */
  hiddenFromSearch?: boolean;
  onToggleHidden?: ((company: DirectoryCompany) => void) | undefined;
}) {
  const prepHref = companyPrepHref(company);
  const roles = company.openRoles === 1 ? 'role' : 'roles';
  const remoteFriendly = company.remoteShare >= REMOTE_NOTE_SHARE;
  const starKey = company.slug || company.id;
  const searchTarget = company.slug || company.name;
  const meta = [
    company.newRoles7d > 0 ? `+${formatCount(company.newRoles7d)} this week` : null,
    remoteFriendly ? `${formatShare(company.remoteShare)} remote` : null,
  ].filter(Boolean);
  const studio = useJobsStudioOptional();
  const fallbackStore = useJobsStudioStore();
  const pinId = `company:${company.slug || company.name}`;
  const pinned =
    (studio?.prefs ?? fallbackStore.prefs).pins.find((pin) => pin.id === pinId) ?? null;
  const pinItem = studio?.pinItem ?? fallbackStore.pinItem;
  const unpinItem = studio?.unpinItem ?? fallbackStore.unpinItem;
  const notes = [watching ? 'Alerts on' : null, hiddenFromSearch ? 'Hidden from Find jobs' : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <li
      className={cn(
        'jobs-card jobs-card--interactive group relative flex min-w-0 flex-col border-border-default bg-surface-100 p-3',
        comparing &&
          'jobs-card--active border-accent hover:border-accent shadow-[inset_3px_0_var(--accent)]',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <CompanyLogo name={company.name} slug={company.slug} logoUrl={company.logoUrl} size="sm" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold leading-5 tracking-[-0.01em] text-ink [overflow-wrap:anywhere]">
            <Link
              to={jobSearchPath({ company: searchTarget, role })}
              onClick={() => trackMarket('company_roles')}
              title={`${company.name}: ${formatCount(company.openRoles)} open ${roles}`}
              className={cn(
                'rounded-sm after:absolute after:inset-0 after:z-0 after:rounded-[inherit]',
                FOCUS,
              )}
            >
              {company.name}
            </Link>
          </h3>
          <p className="mt-0.5 text-[length:var(--fs-xs,0.75rem)] leading-4 tabular-nums text-ink3 [overflow-wrap:anywhere]">
            <span className="font-semibold text-ink">{formatCount(company.openRoles)}</span> open{' '}
            {roles}
            {meta.length > 0 ? <span> · {meta.join(' · ')}</span> : null}
          </p>
        </div>
      </div>

      {notes ? (
        <p className="mt-1 text-[length:var(--fs-xs,0.75rem)] font-medium text-ink2">{notes}</p>
      ) : null}

      {company.topRoles.length > 0 ? (
        <ul
          aria-label="Hiring most for"
          className="pointer-events-none mt-2 flex min-w-0 flex-wrap gap-1"
        >
          {company.topRoles.slice(0, 2).map((topRole) => (
            <li
              key={topRole}
              className="jobs-tag h-auto min-h-5 max-w-full whitespace-normal py-0.5 leading-tight [overflow-wrap:anywhere]"
            >
              {roleLabel(topRole)}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="min-h-3 flex-1" aria-hidden />
      <div className="jobs-company-card__foot pointer-events-none relative z-10 flex min-w-0 flex-wrap items-center gap-1 border-t border-border-muted pt-2 [&>*]:pointer-events-auto">
        {company.hasProfile ? (
          // The profile opens over the grid, not inside the card: an inline
          // panel pushed the whole row of cards down.
          <FilterDropdown
            label="About"
            ariaLabel={`About ${company.name}`}
            panelAriaLabel={`About ${company.name}`}
            variant="quiet"
            align="end"
            width={340}
            className="jobs-company-card__about"
          >
            {() => (
              <ProfileOnOpen>
                <CompanyPopoverBody
                  boardId={company.id}
                  fallbackName={company.name}
                  fallbackLogoUrl={company.logoUrl}
                  fallbackSlug={company.slug}
                  rolesLink={false}
                />
              </ProfileOnOpen>
            )}
          </FilterDropdown>
        ) : null}
        {prepHref ? (
          <LearnLink
            href={prepHref}
            onClick={() => trackMarket('company_prep')}
            aria-label={`Prepare for ${company.name} interviews`}
            title="Interview prep on Learn"
            className={cn(QUIET_BTN, 'gap-1 px-1.5 text-[length:var(--fs-xs,0.75rem)] font-medium')}
          >
            <GraduationCap className="size-3.5" aria-hidden />
            Prep
          </LearnLink>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {onToggleStar ? (
            <button
              type="button"
              onClick={() => onToggleStar(starKey)}
              aria-pressed={starred}
              aria-label={starred ? `Unstar ${company.name}` : `Star ${company.name}`}
              title={starred ? 'Starred: click to unstar' : 'Star this company'}
              className={cn(QUIET_BTN, 'w-7 justify-center', starred && 'text-ink')}
            >
              <Star className={cn('size-3.5', starred && 'fill-current')} aria-hidden />
            </button>
          ) : null}
          <MoreMenu label={`More for ${company.name}`} iconOnly width={260}>
            {(close) => (
              <>
                {onToggleCompare ? (
                  <MenuItem
                    icon={Columns3}
                    label={comparing ? 'Remove from compare' : 'Add to compare'}
                    hint={
                      comparing
                        ? 'In the compare tray'
                        : compareFull
                          ? `Compare holds ${COMPARE_LIMIT}; remove one first`
                          : `Side by side with up to ${COMPARE_LIMIT - 1} more`
                    }
                    disabled={!comparing && compareFull}
                    close={close}
                    onClick={() => onToggleCompare(company)}
                  />
                ) : null}
                <MenuItem
                  icon={pinned ? PinOff : Pin}
                  label={pinned ? 'Unpin from the right dock' : 'Pin to Studio'}
                  close={close}
                  onClick={() =>
                    pinned
                      ? unpinItem(pinId)
                      : pinItem({
                          id: pinId,
                          kind: 'company',
                          label: company.name,
                          subtitle: `${formatCount(company.openRoles)} open ${roles}`,
                          to: jobSearchPath({ company: searchTarget, role }),
                        })
                  }
                />
                {company.newRoles7d > 0 || company.remoteShare > 0 ? (
                  <MenuLabel>Roles in Find jobs</MenuLabel>
                ) : null}
                {company.newRoles7d > 0 ? (
                  <MenuItem
                    icon={Sparkles}
                    label="Posted this week"
                    hint={`${formatCount(company.newRoles7d)} new`}
                    to={jobSearchPath({ company: searchTarget, role, postedWithinDays: 7 })}
                    close={close}
                  />
                ) : null}
                {company.remoteShare > 0 ? (
                  <MenuItem
                    icon={Globe2}
                    label="Remote roles"
                    hint={`${formatShare(company.remoteShare)} of open roles`}
                    to={jobSearchPath({ company: searchTarget, role, remote: 'true' })}
                    close={close}
                  />
                ) : null}
                <MenuItem
                  icon={MessagesSquare}
                  label="Practice mock interview"
                  hint={`Résumé-aware prep for ${company.name}`}
                  to={`${JOBS_PATHS.mockInterviews}?company=${encodeURIComponent(company.name)}`}
                  close={close}
                />
                {onToggleWatch || onToggleHidden ? <MenuLabel>Your feed</MenuLabel> : null}
                {onToggleWatch ? (
                  <MenuItem
                    icon={watching ? BellOff : Bell}
                    label={watching ? 'Stop new-role alerts' : 'Alert me to new roles'}
                    hint={
                      watching
                        ? 'You get an alert when it posts'
                        : `An alert when ${company.name} posts`
                    }
                    close={close}
                    onClick={() => onToggleWatch(company)}
                  />
                ) : null}
                {onToggleHidden ? (
                  <MenuItem
                    icon={hiddenFromSearch ? Eye : EyeOff}
                    label={hiddenFromSearch ? 'Show in Find jobs' : 'Hide from Find jobs'}
                    hint={
                      hiddenFromSearch
                        ? 'Its roles are hidden from your results'
                        : 'Not interested: skip its roles'
                    }
                    close={close}
                    onClick={() => onToggleHidden(company)}
                  />
                ) : null}
              </>
            )}
          </MoreMenu>
        </span>
      </div>
    </li>
  );
}
