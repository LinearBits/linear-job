import { useEffect, useRef, type ReactNode } from 'react';
import { Link, parsePath, useLocation } from 'react-router-dom';
import { Keyboard, Pin, Search, Settings, X, type LucideIcon } from 'lucide-react';
import { openGlobalSearch } from '@/lib/search/searchEvents';
import { cn } from '@/lib/utils/cn';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { useAuthOptional } from '@/platform/session/authContext';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useJobsAccessDenied } from '@jobs/platform/api/jobsAccessSignal';
import { useActiveApplicationsCount, useInboxUnread } from '@jobs/shell/pipeline';
import { RoleSwitcher } from '@jobs/shell/roles/RoleSwitcher';
import { useJobsStudio } from './JobsStudioContext';
import { pinIcon } from './pinIcon';
import {
  isStudioItemActive,
  STUDIO_EMPLOYER_ITEM,
  STUDIO_NAV_GROUPS,
  useStudioItemVisible,
  visibleStudioGroups,
} from './studioNav';

interface NavBadge {
  count: number;
  label: string;
}

function matchesPinnedAddress(address: string, pin: string): boolean {
  const current = parsePath(address);
  const target = parsePath(pin);
  const canonicalQuery = (search?: string) => {
    const params = new URLSearchParams(search);
    params.sort();
    return params.toString();
  };
  return (
    current.pathname === target.pathname &&
    current.hash === target.hash &&
    canonicalQuery(current.search) === canonicalQuery(target.search)
  );
}

function DrawerLink({
  to,
  icon: Icon,
  label,
  active,
  nested,
  badge,
  onNavigate,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  active: boolean;
  nested: boolean;
  badge?: NavBadge | null;
  onNavigate: () => void;
}) {
  return (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      onClick={(event) => {
        guardUnsavedLinkClick(event);
        if (!event.defaultPrevented) onNavigate();
      }}
      className={cn(nested ? 'jobs-tree-leaf' : 'jobs-tree-row', active && 'is-active')}
    >
      <span className="jobs-tree-icon">
        <Icon
          className={nested ? 'h-3.5 w-3.5' : 'h-4 w-4'}
          strokeWidth={active ? 2.25 : 2}
          aria-hidden
        />
      </span>
      <span className="jobs-tree-label">{label}</span>
      {badge ? (
        <span role="img" aria-label={badge.label} className="jobs-tree-badge">
          {badge.count > 99 ? '99+' : badge.count}
        </span>
      ) : null}
    </Link>
  );
}

function DrawerBranch({
  label,
  icon: Icon,
  count,
  children,
}: {
  label: string;
  icon: LucideIcon;
  count?: number;
  children: ReactNode;
}) {
  return (
    <li>
      <div className="jobs-tree-row jobs-tree-row--branch jobs-tree-row--static">
        <span className="jobs-tree-icon">
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        <span className="jobs-tree-label">{label}</span>
        {count != null ? <span className="jobs-tree-count">{count}</span> : null}
      </div>
      <ul className="jobs-tree-children" aria-label={label}>
        {children}
      </ul>
    </li>
  );
}

/**
 * Every Jobs page where the header has no room for them (a phone): the page
 * groups, pins, the role search, Hiring Studio, settings and help. The header's
 * ≡ button opens it; picking a page closes it.
 */
export function JobsNavDrawer() {
  const { pathname, search, hash } = useLocation();
  const address = pathname + search + hash;
  const { prefs, mobileNavOpen, setMobileNavOpen, requestOpenShortcuts, requestOpenPalette } =
    useJobsStudio();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const activeApps = useActiveApplicationsCount() ?? 0;
  const unreadInbox = useInboxUnread();
  const visible = useStudioItemVisible();
  const globalSearchEnabled = useFeatureGate()(['global_search']);
  const groups = visibleStudioGroups(STUDIO_NAV_GROUPS, visible);
  const accessDenied = useJobsAccessDenied();
  const auth = useAuthOptional();
  const signedIn = Boolean(auth?.configured && !auth.loading && auth.userId && !auth.isAnonymous);
  const pins = prefs.pins;
  const close = () => setMobileNavOpen(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const shownAddress = useRef(address);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (mobileNavOpen && !el.open && typeof el.showModal === 'function') {
      openerRef.current =
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : document.querySelector<HTMLElement>('[aria-controls="jobs-navigation"]');
      el.showModal();
    } else if (!mobileNavOpen && el.open && typeof el.close === 'function') {
      el.close();
    }
    if (!mobileNavOpen && openerRef.current) {
      // Back to the ≡ that opened it, unless the page already moved focus on.
      const opener = openerRef.current;
      openerRef.current = null;
      const active = document.activeElement;
      if (opener.isConnected && (!active || active === document.body || el.contains(active))) {
        opener.focus();
      }
    }
  }, [mobileNavOpen]);

  // Back/forward or a page's own redirect moves on without a drawer link: close it too.
  useEffect(() => {
    if (shownAddress.current === address) return;
    shownAddress.current = address;
    setMobileNavOpen(false);
  }, [address, setMobileNavOpen]);

  const badgeFor = (id: string): NavBadge | null => {
    if (id === 'tracker' && activeApps > 0) {
      return {
        count: activeApps,
        label: `${activeApps} active application${activeApps === 1 ? '' : 's'}`,
      };
    }
    if (id === 'inbox' && unreadInbox > 0) {
      return { count: unreadInbox, label: `${unreadInbox} unread in your inbox` };
    }
    return null;
  };

  return (
    <dialog
      id="jobs-navigation"
      ref={dialogRef}
      aria-label="Jobs navigation"
      onClose={close}
      onKeyDown={(event) => {
        if (
          globalSearchEnabled &&
          !event.defaultPrevented &&
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === 'k'
        ) {
          event.preventDefault();
          const opener = openerRef.current;
          event.currentTarget.close();
          close();
          if (opener) openGlobalSearch(opener);
          else openGlobalSearch();
        }
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) close();
      }}
      className="jobs-studio-drawer"
    >
      {mobileNavOpen ? (
        <div className="flex h-full flex-col bg-panel">
          <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--jobs-hairline)] px-3">
            <span className="text-[length:var(--fs-sm)] font-semibold text-ink">Jobs</span>
            <button
              type="button"
              onClick={close}
              aria-label="Close Jobs navigation"
              className="jobs-topbar-btn jobs-topbar-btn--icon"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          {signedIn && !accessDenied ? (
            <div className="shrink-0 px-2 pt-2">
              <RoleSwitcher className="w-full" />
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3 pt-2 [scrollbar-width:thin]">
            <nav aria-label="All Jobs pages">
              <ul className="jobs-tree">
                {groups.map((group) => {
                  const [only] = group.items;
                  if (group.items.length === 1 && only) {
                    return (
                      <li key={group.id}>
                        <DrawerLink
                          to={only.to}
                          icon={only.icon}
                          label={only.label}
                          active={isStudioItemActive(only, pathname)}
                          nested={false}
                          badge={badgeFor(only.id)}
                          onNavigate={close}
                        />
                      </li>
                    );
                  }
                  return (
                    <DrawerBranch key={group.id} label={group.label} icon={group.icon}>
                      {group.items.map((item) => (
                        <li key={item.id}>
                          <DrawerLink
                            to={item.to}
                            icon={item.icon}
                            label={item.label}
                            active={isStudioItemActive(item, pathname)}
                            nested
                            badge={badgeFor(item.id)}
                            onNavigate={close}
                          />
                        </li>
                      ))}
                    </DrawerBranch>
                  );
                })}
                {pins.length > 0 ? (
                  <DrawerBranch label="Pinned" icon={Pin} count={pins.length}>
                    {pins.map((pin) => (
                      <li key={pin.id}>
                        <DrawerLink
                          to={pin.to}
                          icon={pinIcon(pin)}
                          label={pin.label}
                          active={matchesPinnedAddress(address, pin.to)}
                          nested
                          onNavigate={close}
                        />
                      </li>
                    ))}
                  </DrawerBranch>
                ) : null}
              </ul>
            </nav>
          </div>

          <div className="flex shrink-0 flex-col gap-px border-t border-[var(--jobs-hairline)] p-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]">
            {/* Phones leave Jump out of the bar to keep it on one line; it lives here. */}
            <button
              type="button"
              onClick={() => {
                close();
                requestOpenPalette();
              }}
              className="jobs-tree-row"
            >
              <span className="jobs-tree-icon">
                <Search className="h-4 w-4" aria-hidden />
              </span>
              <span className="jobs-tree-label">Jump to a page or action</span>
            </button>
            {visible(STUDIO_EMPLOYER_ITEM) ? (
              <DrawerLink
                to={STUDIO_EMPLOYER_ITEM.to}
                icon={STUDIO_EMPLOYER_ITEM.icon}
                label={STUDIO_EMPLOYER_ITEM.label}
                active={isStudioItemActive(STUDIO_EMPLOYER_ITEM, pathname)}
                nested={false}
                onNavigate={close}
              />
            ) : null}
            <DrawerLink
              to={JOBS_PATHS.settings}
              icon={Settings}
              label="Settings"
              active={pathname === JOBS_PATHS.settings}
              nested={false}
              onNavigate={close}
            />
            <button
              type="button"
              data-keyboard-only=""
              onClick={() => {
                close();
                requestOpenShortcuts();
              }}
              className="jobs-tree-row"
            >
              <span className="jobs-tree-icon">
                <Keyboard className="h-4 w-4" aria-hidden />
              </span>
              <span className="jobs-tree-label">Keyboard shortcuts</span>
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
