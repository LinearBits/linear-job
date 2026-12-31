import { type ReactNode } from 'react';
import {
  LandingFeedbackBadge,
  LandingLink,
  LandingSectionHeader,
  LandingShellFrame,
  type LandingPillar,
} from '@linearbits/shell-kit/landing/LandingShell';
import { useAuthOptional } from '@/platform/session/authContext';
import { useEntitlements } from '../../hooks/useEntitlements';

export type { LandingPillar };
export { LandingFeedbackBadge, LandingLink, LandingSectionHeader };

export interface LandingViewer {
  loading: boolean;
  signedIn: boolean;
  isPro: boolean;
  isStaff: boolean;
  isPaidOrStaff: boolean;
}

export function LandingShell({
  onNavigate,
  children,
  ...rest
}: Omit<Parameters<typeof LandingShellFrame>[0], 'children'> & {
  readonly children: ReactNode | ((viewer: LandingViewer) => ReactNode);
}) {
  const auth = useAuthOptional();
  const ent = useEntitlements();
  const isPro = ent.effectivePlanId !== 'free';
  const isStaff = ent.isAdmin;
  const viewer: LandingViewer = {
    loading: Boolean(auth?.loading || ent.loading),
    signedIn: Boolean(auth && !auth.isAnonymous && auth.userId),
    isPro,
    isStaff,
    isPaidOrStaff: isPro || isStaff,
  };
  const header = (
    <header className="lb-header">
      <div className="lb-landing__container flex items-center justify-between gap-4 py-3">
        <LandingLink
          href="/"
          onNavigate={onNavigate}
          className="text-sm font-semibold tracking-tight text-foreground"
        >
          LinearBits
        </LandingLink>
        <div className="flex items-center gap-2">
          {viewer.signedIn ? (
            <LandingLink
              href="/jobs"
              onNavigate={onNavigate}
              className="lb-btn lb-btn--primary lb-btn--sm"
            >
              Jobs Cockpit
            </LandingLink>
          ) : (
            <LandingLink
              href="/jobs/search"
              onNavigate={onNavigate}
              className="lb-btn lb-btn--ghost lb-btn--sm"
            >
              Browse roles
            </LandingLink>
          )}
        </div>
      </div>
    </header>
  );
  return (
    <LandingShellFrame {...rest} signedIn={viewer.signedIn} onNavigate={onNavigate} header={header}>
      {typeof children === 'function' ? children(viewer) : children}
    </LandingShellFrame>
  );
}
