import { useCallback, useEffect, useRef, useState } from 'react';
import { useOptionalEntitlements } from '@linearbits/shared/billing/EntitlementsProvider';
import { useAuthOptional } from '@/platform/session/authContext';
import { useOptionalPremiumUpgrade } from '@/store/billing/premiumUpgradeContext';
import { platformFetch } from '@jobs/platform/api/platformClient';

/**
 * - `granted`: the tools run.
 * - `upgrade`: a plan includes them — show the lock and the upgrade path.
 * - `unavailable`: no plan includes them yet — say so, no upgrade pitch.
 * - `signin`: a guest — sign in first.
 * - `unknown`: the check failed — say so and offer `retry`.
 * - `loading`: not known yet; nothing locked is drawn, so a subscriber never sees a lock flash.
 */
type AiResumeAccessState = 'loading' | 'granted' | 'upgrade' | 'unavailable' | 'signin' | 'unknown';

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
const RECHECK_MS = [5_000, 30_000] as const;

// One answer per account per tab; signing in/out or updating a BYOK key asks
// again. A failed read is no answer, so it is not kept.
const byAccount = new Map<string, Promise<FeatureGate | null>>();
const listeners = new Set<() => void>();

function readGate(account: string, force = false): Promise<FeatureGate | null> {
  let pending = force ? undefined : byAccount.get(account);
  if (!pending) {
    pending = platformFetch<JobsAccessResponse>('/api/jobs/access')
      .then((res) => {
        const gate = res?.features?.[FEATURE];
        return gate && gate.state !== 'unknown' ? gate : null;
      })
      .catch(() => null);
    const read = pending;
    byAccount.set(account, read);
    void read.then((gate) => {
      if (gate === null && byAccount.get(account) === read) byAccount.delete(account);
    });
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
  /** Asks the server again, for `unknown`. */
  retry: () => void;
}

function fallbackMessage(state: AiResumeAccessState): string {
  if (state === 'signin') return `Sign in to use ${LABEL}.`;
  if (state === 'upgrade') return `${LABEL} come with a paid plan.`;
  if (state === 'unavailable') return `${LABEL} aren’t part of any plan yet.`;
  if (state === 'unknown') return `We could not check your access to ${LABEL}. Try again.`;
  return '';
}

/**
 * Whether the viewer may use the AI résumé tools (rewrite, tailor with AI, AI
 * parsing, semantic ATS match), from the server's own gate (`GET
 * /api/jobs/access`, the `ai_resume` entitlement). While that read fails the
 * entitlement flag may grant the tools but never deny them: the state is
 * `unknown`, and the check runs again.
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
      setRead((prev) =>
        gate === null && prev?.account === account && prev.gate ? prev : { account, gate },
      );
    });
    return () => {
      alive = false;
    };
  }, [account, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  const unanswered = read?.account === account && read.gate === null;
  const rechecks = useRef(0);
  useEffect(() => {
    if (!unanswered) {
      rechecks.current = 0;
      return;
    }
    const delay = RECHECK_MS[rechecks.current];
    if (delay === undefined) return;
    const timer = window.setTimeout(() => {
      rechecks.current += 1;
      retry();
    }, delay);
    return () => window.clearTimeout(timer);
    // `read` is a new object per answer, so each failed check arms the next one.
  }, [read, unanswered, retry]);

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
    gate === undefined ? 'loading' : gate ? gate.state : fallbackAllowed ? 'granted' : 'unknown';
  return {
    state,
    allowed: gate ? gate.allowed : gate === null && fallbackAllowed,
    message: gate?.message?.trim() || fallbackMessage(state),
    startUpgrade,
    canUpgrade: premiumUpgrade !== null,
    retry,
  };
}

/** Clear cached reads and notify active hooks (e.g. after connecting a BYOK key). */
export function resetAiResumeAccessCache(): void {
  byAccount.clear();
  for (const listener of listeners) listener();
}
