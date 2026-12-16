import { Fragment, type KeyboardEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { useAuthOptional } from '@/platform/session/authContext';
import { cn } from '@/lib/utils/cn';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { companionConnectionIssue } from '@jobs/shell/hub/shared/companionConnectionIssue';
import { JobsNavLink, NavCount } from '@jobs/shell/nav/JobsNavLink';
import {
  shortLabel,
  workspaceSections,
  type JobsRoute,
  type JobsWorkspace,
} from '@jobs/shell/nav/jobsNav';
import { useNavBadges, workspaceBadge } from '@jobs/shell/nav/useJobsNav';

/** Keep the runner's private details in AI Apply. Only surface actionable status here. */
function useApplyActivity(enabled: boolean) {
  const { state } = useCompanionBridge();
  const extensionOn = useFeatureFlag('jobs_extension');
  const auth = useAuthOptional();
  if (
    !enabled ||
    !extensionOn ||
    auth?.impersonating ||
    !state.connected ||
    state.aiApplyEntitled === false ||
    companionConnectionIssue(state)
  ) {
    return null;
  }
  const count = state.aiApplyNeedsUser;
  if (count > 0) {
    return {
      running: false,
      count,
      label: count === 1 ? '1 application needs you' : `${count} applications need you`,
    };
  }
  if (state.aiApplyBusy) return { running: true, count: 0, label: 'Applying now' };
  return null;
}

const NAV_KEYS = new Set(['ArrowRight', 'ArrowLeft', 'Home', 'End']);

/** ←/→ walk the visible links and disclosures, Home/End jump to the ends. */
function walkNavLinks(event: KeyboardEvent<HTMLElement>) {
  if (
    event.defaultPrevented ||
    !NAV_KEYS.has(event.key) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;
  const all = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('a[href], button[aria-haspopup]'),
  );
  const shown = all.filter((el) => el.getClientRects().length > 0);
  const links = shown.length > 0 ? shown : all;
  // Left/right on a portaled menu row moves across the header as well.
  const inPanel = !event.currentTarget.contains(document.activeElement);
  const index = inPanel
    ? links.findIndex((control) => control.getAttribute('aria-expanded') === 'true')
    : links.indexOf(document.activeElement as HTMLElement);
  if (index === -1) return;
  event.preventDefault();
  const step = event.key === 'ArrowRight' ? 1 : -1;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? links.length - 1
        : (index + step + links.length) % links.length;
  const target = links[next];
  target?.focus();
  if (inPanel && target?.matches('button[aria-expanded="false"]')) target.click();
}

/** Stable across rail changes so a focused menu stays open while the rail expands. */
export function JobsWorkspaceNav({
  workspaces,
  route,
  signedIn,
}: {
  workspaces: readonly JobsWorkspace[];
  route: JobsRoute;
  signedIn: boolean;
}) {
  const badgeFor = useNavBadges();
  const ai = workspaces
    .find((space) => space.id === 'apply')
    ?.pages.find((page) => page.id === 'ai-apply');
  const activity = useApplyActivity(signedIn && Boolean(ai));

  return (
    <nav aria-label="Jobs" className="jobs-topbar-nav" onKeyDown={walkNavLinks}>
      {workspaces.map((workspace) => {
        const { id, pages, hue } = workspace;
        const [first] = pages;
        if (!first) return null;

        // Keep Home and search one click away. A single destination needs no menu.
        if (
          id === 'home' ||
          (pages.length === 1 && !first.children?.length && !first.subroutes?.length)
        ) {
          return pages.map((page) => {
            const landing = (id === 'home' || workspace.secondary) && page === first;
            return (
              <JobsNavLink
                key={page.id}
                to={page.to}
                icon={landing ? workspace.icon : page.icon}
                label={landing ? workspace.label : shortLabel(page)}
                subtitle={page.subtitle}
                active={route.page === page}
                signedIn={signedIn}
                requiresAuth={page.requiresAuth}
                hue={hue}
                badge={badgeFor(page)}
                className={cn(
                  'jobs-topbar-btn jobs-topbar-link',
                  id === 'home' && 'jobs-topbar-home',
                  page.id === 'search' && 'jobs-topbar-search',
                  workspace.secondary && 'jobs-topbar-hiring',
                )}
              />
            );
          });
        }
        const active = route.page && pages.includes(route.page) ? (route.leaf ?? route.page) : null;
        const status = id === 'apply' ? activity : null;
        const badge = status?.count
          ? { ...status, hot: true }
          : workspaceBadge(workspace, badgeFor);
        const name = active && active === ai ? active.label : shortLabel(workspace);
        const detail =
          active && active !== ai ? ('to' in active ? shortLabel(active) : active.label) : null;
        const label = [name, detail, status?.label ?? badge?.label].filter(Boolean).join(' · ');

        return (
          <span
            key={id}
            data-hue={hue}
            data-space={id}
            data-running={status?.running || undefined}
            className="jobs-workspace"
            title={label}
          >
            <FilterDropdown
              label={workspace.label}
              value={name}
              ariaLabel={label}
              ariaCurrent={active ? 'true' : undefined}
              triggerDetail={
                <>
                  {detail ? <span className="jobs-workspace-detail">{detail}</span> : null}
                  {badge ? <NavCount badge={badge} /> : null}
                </>
              }
              icon={status?.running ? LoaderCircle : workspace.icon}
              variant="quiet"
              width={320}
              keepMounted
            >
              {(close) => (
                <div className="jobs-workspace-menu">
                  {workspaceSections(workspace).map(({ label: heading, links }) => (
                    <Fragment key={heading}>
                      <p className="jobs-workspace-heading">{heading}</p>
                      {links.map(({ page, entry, to }) => (
                        <JobsNavLink
                          key={to}
                          to={to}
                          icon={entry.icon}
                          label={entry.label}
                          subtitle={entry === ai && status ? status.label : entry.subtitle}
                          active={entry === active}
                          badge={entry === page ? badgeFor(page) : null}
                          requiresAuth={page.requiresAuth}
                          signedIn={signedIn}
                          menuItem
                          className={cn(
                            'jobs-workspace-link',
                            entry === ai && 'jobs-workspace-link--ai',
                          )}
                          onNavigate={close}
                        />
                      ))}
                    </Fragment>
                  ))}
                </div>
              )}
            </FilterDropdown>
          </span>
        );
      })}
    </nav>
  );
}
