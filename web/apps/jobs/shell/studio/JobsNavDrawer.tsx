import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { parsePath, useLocation } from 'react-router-dom';
import {
  BriefcaseBusinessIcon,
  ChevronDownIcon,
  PinIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import { openGlobalSearch } from '@/lib/search/searchEvents';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import {
  isNavActive,
  resolveJobsRoute,
  shortLabel,
  workspaceSections,
} from '@jobs/shell/nav/jobsNav';
import { JobsNavLink, NavCount } from '@jobs/shell/nav/JobsNavLink';
import {
  useJobsSignedIn,
  useJobsWorkspaces,
  useNavBadges,
  workspaceBadge,
} from '@jobs/shell/nav/useJobsNav';
import { useJobsStudio } from './JobsStudioContext';
import { pinIcon } from './pinIcon';

function samePinnedAddress(address: string, pin: string): boolean {
  const current = parsePath(address);
  const target = parsePath(pin);
  const query = (search?: string) => {
    const params = new URLSearchParams(search);
    params.sort();
    return params.toString();
  };
  return (
    current.pathname === target.pathname &&
    current.hash === target.hash &&
    query(current.search) === query(target.search)
  );
}

function Branch({
  label,
  icon: Icon,
  hue,
  aside,
  defaultOpen = false,
  children,
}: {
  label: string;
  icon: LucideIcon;
  hue?: string;
  aside?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <li data-hue={hue}>
      <button
        tabIndex={0}
        type="button"
        className="jobs-tree-branch"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon className="jobs-nav-icon" aria-hidden />
        <span className="jobs-nav-label">{label}</span>
        {aside}
        <ChevronDownIcon className="jobs-tree-chevron" aria-hidden />
      </button>
      <ul
        id={id}
        className="jobs-tree-children"
        aria-label={label}
        hidden={!open}
        inert={!open}
        aria-hidden={!open || undefined}
      >
        {children}
      </ul>
    </li>
  );
}

export function JobsNavDrawer() {
  const { pathname, search, hash } = useLocation();
  const address = pathname + search + hash;
  const current = resolveJobsRoute(pathname);
  const { prefs, mobileNavOpen, setMobileNavOpen } = useJobsStudio();
  const workspaces = useJobsWorkspaces();
  const inside = current.workspace?.id ?? 'home';
  // Home has no branch of its own to open: show the pipeline's pages under it.
  const openBranch = inside === 'home' ? 'pipeline' : inside;
  const badgeFor = useNavBadges();
  const signedIn = useJobsSignedIn();
  const globalSearchEnabled = useFeatureGate()(['global_search']);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const shownAddress = useRef(address);
  const close = () => setMobileNavOpen(false);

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

  return (
    <dialog
      id="jobs-navigation"
      ref={dialogRef}
      aria-label="Jobs navigation"
      onClose={close}
      onKeyDown={(event) => {
        const searchKey = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
        if (!globalSearchEnabled || event.defaultPrevented || !searchKey) return;
        event.preventDefault();
        const opener = openerRef.current;
        event.currentTarget.close();
        close();
        if (opener) openGlobalSearch(opener);
        else openGlobalSearch();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) close();
      }}
      className="jobs-studio-drawer"
    >
      {mobileNavOpen ? (
        <div className="jobs-drawer">
          <header className="jobs-drawer__head">
            <span className="jobs-drawer__title">
              <BriefcaseBusinessIcon className="jobs-drawer__mark" aria-hidden />
              Linear Jobs
            </span>
            <button
              tabIndex={0}
              type="button"
              onClick={close}
              aria-label="Close Jobs navigation"
              className="jobs-topbar-btn jobs-topbar-btn--icon"
            >
              <XIcon className="jobs-nav-icon" aria-hidden />
            </button>
          </header>

          <nav aria-label="All Jobs pages" className="jobs-drawer__body">
            <ul className="jobs-tree">
              {workspaces.map((workspace) => {
                const [only] = workspace.pages;
                if (
                  workspace.pages.length === 1 &&
                  only &&
                  !only.children?.length &&
                  !only.subroutes?.length
                ) {
                  return (
                    <li key={workspace.id} data-hue={workspace.hue}>
                      <JobsNavLink
                        to={only.to}
                        icon={only.icon}
                        label={only.label}
                        active={isNavActive(only, pathname)}
                        requiresAuth={only.requiresAuth}
                        signedIn={signedIn}
                        className="jobs-tree-row"
                        onNavigate={close}
                      />
                    </li>
                  );
                }
                const badge = workspaceBadge(workspace, badgeFor);
                return (
                  <Branch
                    key={workspace.id}
                    label={shortLabel(workspace)}
                    icon={workspace.icon}
                    hue={workspace.hue}
                    defaultOpen={workspace.id === openBranch}
                    aside={badge ? <NavCount badge={badge} /> : null}
                  >
                    {workspaceSections(workspace).flatMap((section) =>
                      section.links.map(({ entry, page, to }) => (
                        <li key={to}>
                          <JobsNavLink
                            to={to}
                            icon={entry.icon}
                            label={entry.label}
                            active={(current.leaf ?? current.page) === entry}
                            badge={entry === page ? badgeFor(page) : null}
                            requiresAuth={page.requiresAuth}
                            signedIn={signedIn}
                            className="jobs-tree-leaf"
                            onNavigate={close}
                          />
                        </li>
                      )),
                    )}
                  </Branch>
                );
              })}
              {prefs.pins.length > 0 ? (
                <Branch
                  label="Pinned"
                  icon={PinIcon}
                  defaultOpen
                  aside={<span className="jobs-tree-count">{prefs.pins.length}</span>}
                >
                  {prefs.pins.map((pin) => (
                    <li key={pin.id}>
                      <JobsNavLink
                        to={pin.to}
                        icon={pinIcon(pin)}
                        label={pin.label}
                        active={samePinnedAddress(address, pin.to)}
                        className="jobs-tree-leaf"
                        onNavigate={close}
                      />
                    </li>
                  ))}
                </Branch>
              ) : null}
            </ul>
          </nav>
        </div>
      ) : null}
    </dialog>
  );
}
