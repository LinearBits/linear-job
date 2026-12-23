import { useCallback, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOptionalEntitlements } from '@linearbits/shared/billing/EntitlementsProvider';
import { useAuthOptional } from '@/platform/session/authContext';
import { useOptionalPremiumUpgrade } from '@/shell/jobsHostSeam';
import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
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
const AI_RESUME_ACCESS_QUERY_KEY = ['jobs', 'access', FEATURE] as const;

async function fetchGate(): Promise<FeatureGate> {
  const res = await platformFetch<JobsAccessResponse>('/api/jobs/access');
  const gate = res?.features?.[FEATURE];
  if (!gate || gate.state === 'unknown') {
    throw new Error('Could not check AI résumé access');
  }
  return gate;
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
  const runtime = useAppRuntime();
  const auth = useAuthOptional();
  const entitlements = useOptionalEntitlements();
  const premiumUpgrade = useOptionalPremiumUpgrade();
  const account = auth?.isAnonymous || !auth?.userId ? 'guest' : auth.userId;

  const query = useQuery(
    {
      queryKey: [...AI_RESUME_ACCESS_QUERY_KEY, account],
      queryFn: fetchGate,
      staleTime: Infinity,
      retry: false,
      networkMode: 'always',
    },
    runtime.queryClient,
  );

  const refetchRef = useRef(query.refetch);
  refetchRef.current = query.refetch;
  const retry = useCallback(() => {
    void refetchRef.current();
  }, []);

  // A failed check with no previous answer re-checks on a short backoff.
  // A re-check puts the query back to pending; it is still unanswered.
  const unanswered = query.errorUpdateCount > 0 && query.data === undefined;
  const checking = query.isFetching;
  const rechecks = useRef(0);
  useEffect(() => {
    if (!unanswered) {
      rechecks.current = 0;
      return;
    }
    if (checking) return;
    const delay = RECHECK_MS[rechecks.current];
    if (delay === undefined) return;
    const timer = window.setTimeout(() => {
      rechecks.current += 1;
      void refetchRef.current();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [checking, query.errorUpdateCount, unanswered]);

  const startUpgrade = useCallback(() => {
    premiumUpgrade?.open({
      source: `jobs:${source}`,
      featureLabel: LABEL,
      returnPath: `${window.location.pathname}${window.location.search}`,
    });
  }, [premiumUpgrade, source]);

  const gate = query.data;
  const fallbackAllowed = entitlements?.can(FEATURE) ?? false;
  const state: AiResumeAccessState =
    query.isPending && !unanswered
      ? 'loading'
      : gate
        ? gate.state
        : fallbackAllowed
          ? 'granted'
          : 'unknown';
  return {
    state,
    allowed: gate ? gate.allowed : unanswered && fallbackAllowed,
    message: gate?.message?.trim() || fallbackMessage(state),
    startUpgrade,
    canUpgrade: premiumUpgrade !== null,
    retry,
  };
}

/** Invalidate cached reads on this runtime (e.g. after connecting a BYOK key). */
export function resetAiResumeAccessCache(runtime: AppRuntime = currentAppRuntime()): void {
  void runtime.queryClient.invalidateQueries({
    queryKey: AI_RESUME_ACCESS_QUERY_KEY,
    refetchType: 'active',
  });
}
