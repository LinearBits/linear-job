import { useCallback, useEffect, useState } from 'react';
import { useOptionalEntitlements } from '@linearbits/shared/billing/EntitlementsProvider';
import { useAuthOptional } from '@/platform/session/authContext';
import { useOptionalPremiumUpgrade } from '@/store/billing/premiumUpgradeContext';
import { platformFetch } from '@jobs/platform/api/platformClient';

/**
 * - `granted`: the tools run.
 * - `upgrade`: a plan includes them — show the lock and the upgrade path.
 * - `unavailable`: no plan includes them yet — say so, no upgrade pitch.
 * - `signin`: a guest — sign in first.
 * - `loading`: not known yet; nothing locked is drawn, so a subscriber never sees a lock flash.
 */
type AiResumeAccessState = 'loading' | 'granted' | 'upgrade' | 'unavailable' | 'signin';

interface FeatureGate {
  allowed: boolean;
  state: Exclude<AiResumeAccessState, 'loading'>;
  message?: string;
}

interface JobsAccessResponse {
  features?: Record<string, FeatureGate | undefined>;
}

const FEATURE = 'ai_resume';
const LABEL = 'AI résumé tools';

// One read per account per tab; signing in/out or updating a BYOK key asks again.
const byAccount = new Map<string, Promise<FeatureGate | null>>();
const listeners = new Set<() => void>();

function readGate(account: string, force = false): Promise<FeatureGate | null> {
  let pending = force ? undefined : byAccount.get(account);
  if (!pending) {
    pending = platformFetch<JobsAccessResponse>('/api/jobs/access')
      .then((res) => res?.features?.[FEATURE] ?? null)
      .catch(() => null);
    byAccount.set(account, pending);
  }
  return pending;
}

export interface AiResumeAccess {
  state: AiResumeAccessState;
  allowed: boolean;
  /** What to tell a viewer who can't use the tools. */
  message: string;
  /** Opens Learn's plan checkout for the plan that includes the tools. */
  startUpgrade: () => void;
  /** False outside Learn's checkout provider (isolated tests). */
  canUpgrade: boolean;
}

function fallbackMessage(state: AiResumeAccessState): string {
  if (state === 'signin') return `Sign in to use ${LABEL}.`;
  if (state === 'upgrade') return `${LABEL} come with a paid plan.`;
  if (state === 'unavailable') return `${LABEL} aren’t part of any plan yet.`;
  return '';
}

/**
 * Whether the viewer may use the AI résumé tools (rewrite, tailor with AI, AI
 * parsing, semantic ATS match), from the server's own gate (`GET
 * /api/jobs/access`, the `ai_resume` entitlement). When that read fails the
 * entitlement flag decides, without offering an upgrade it can't vouch for.
 */
export function useAiResumeAccess(source: string): AiResumeAccess {
  const auth = useAuthOptional();
  const entitlements = useOptionalEntitlements();
  const premiumUpgrade = useOptionalPremiumUpgrade();
  const account = auth?.isAnonymous || !auth?.userId ? 'guest' : auth.userId;
  // Tagged with its account, so another account's answer never shows.
  const [read, setRead] = useState<{ account: string; gate: FeatureGate | null }>();
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const bump = () => setNonce((n) => n + 1);
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);

  // A re-check (tab return, a new key) keeps the last answer on screen until
  // the new one lands; a re-check that fails is no answer, so the last one stands.
  useEffect(() => {
    let alive = true;
    void readGate(account, nonce > 0).then((gate) => {
      if (!alive) return;
      setRead((prev) => (gate === null && prev?.account === account ? prev : { account, gate }));
    });
    return () => {
      alive = false;
    };
  }, [account, nonce]);

  const startUpgrade = useCallback(() => {
    premiumUpgrade?.open({
      source: `jobs:${source}`,
      featureLabel: LABEL,
      returnPath: `${window.location.pathname}${window.location.search}`,
    });
  }, [premiumUpgrade, source]);

  const gate = read?.account === account ? read.gate : undefined;
  const fallbackAllowed = entitlements?.can(FEATURE) ?? false;
  const state: AiResumeAccessState =
    gate === undefined
      ? 'loading'
      : gate
        ? gate.state
        : fallbackAllowed
          ? 'granted'
          : 'unavailable';
  return {
    state,
    allowed: gate ? gate.allowed : gate === null && fallbackAllowed,
    message: gate?.message?.trim() || fallbackMessage(state),
    startUpgrade,
    canUpgrade: premiumUpgrade !== null,
  };
}

/** Clear cached reads and notify active hooks (e.g. after connecting a BYOK key). */
export function resetAiResumeAccessCache(): void {
  byAccount.clear();
  for (const listener of listeners) listener();
}
