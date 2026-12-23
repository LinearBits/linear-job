import { Link } from 'react-router-dom';
import { CheckIcon, LockIcon, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { JobsHue } from '@jobs/design/jobsHue';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import type { NavBadge } from './useJobsNav';

/** A count pill: quiet for totals, hued for things that want attention. */
export function NavCount({ badge }: { badge: NavBadge }) {
  return (
    <span
      role="img"
      aria-label={badge.label}
      className={cn('jobs-nav-badge', badge.hot && 'jobs-nav-badge--hot')}
    >
      {badge.count > 99 ? '99+' : badge.count}
    </span>
  );
}

/**
 * One Jobs nav link — a header button or a drawer row, by `className`: icon,
 * label, an optional count, and a lock for a guest on a members-only page.
 * Asks before leaving unsaved edits, and reports a completed navigation.
 */
export function JobsNavLink({
  to,
  icon: Icon,
  label,
  subtitle,
  active,
  current = 'page',
  badge,
  requiresAuth,
  signedIn = true,
  hue,
  className,
  menuItem = false,
  onNavigate,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  subtitle?: string;
  active: boolean;
  /** What `aria-current` says while active: the page itself, or the group it belongs to. */
  current?: 'page' | 'location' | 'true';
  badge?: NavBadge | null;
  requiresAuth?: boolean | undefined;
  signedIn?: boolean;
  hue?: JobsHue;
  className: string;
  /** Participates in dropdown keyboard navigation and shows the subtitle in the row. */
  menuItem?: boolean;
  onNavigate?: () => void;
}) {
  const locked = Boolean(requiresAuth) && !signedIn;
  const title =
    [label, subtitle].filter(Boolean).join(' — ') + (locked ? ' (Sign-in required)' : '');
  const description = locked
    ? 'Sign-in required'
    : [subtitle, badge?.label].filter(Boolean).join('. ');
  return (
    <Link
      to={to}
      title={menuItem && !locked ? undefined : title}
      data-hue={hue}
      data-option={menuItem || undefined}
      data-requires-auth={requiresAuth ? 'true' : undefined}
      aria-label={menuItem ? label : undefined}
      aria-description={menuItem ? description : undefined}
      aria-current={active ? current : undefined}
      onClick={(event) => {
        guardUnsavedLinkClick(event);
        if (!event.defaultPrevented) onNavigate?.();
      }}
      className={cn(className, active && 'is-active', locked && 'is-locked')}
    >
      <Icon className="jobs-nav-icon" strokeWidth={active ? 2.25 : 2} aria-hidden />
      <span className="jobs-nav-label">
        {label}
        {menuItem && subtitle ? <span className="jobs-nav-subtitle">{subtitle}</span> : null}
      </span>
      {locked ? <LockIcon className="jobs-nav-lock" aria-hidden /> : null}
      {menuItem && active ? <CheckIcon className="jobs-nav-check" aria-hidden /> : null}
      {badge ? <NavCount badge={badge} /> : null}
    </Link>
  );
}
