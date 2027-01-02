import {
  createCheckoutAttemptKey,
  openBillingPortal,
  startCheckout,
} from '@linearbits/shared/billing/api';
import {
  effectivePlanId,
  entitlementsFor,
  hasFeature,
  minPlanForFeature,
  normalizePlanId,
  planDisplayName,
} from '@linearbits/shared/billing/helpers';
import type {
  BillingPlan,
  EntitlementKey,
  FeatureKey,
  PlanId,
} from '@linearbits/shared/billing/types';
import { platformFetchResult, type PlatformResult } from './platformClient';

export type { BillingPlan, EntitlementKey, FeatureKey, PlanId };

export interface BillingPlansResponse {
  plans: BillingPlan[];
  enabled: boolean;
  checkout_enabled?: boolean;
}

export const FEATURE_LABELS: Record<FeatureKey | EntitlementKey, string> = {
  canvas: 'Interview canvas',
  video_creatives: 'Video Creatives',
  learn: 'Library & lessons',
  games: 'Game Dojos',
  plans: 'Practice plans',
  unlimited_ai: 'AI coach access (not sold)',
  priority_support: 'Priority support',
  new_features: 'New features as they ship',
  premium_content: 'Full problem library (Easy, Medium & Hard)',
  problem_scenes: 'Memory House rooms',
  debug_trace: 'Debug tracing',
  memorization: 'Spaced review practice',
  extra_solutions: 'Go & Java solutions',
  scheduling: 'Personal availability & booking links',
  printable_packs: 'Printable study packs',
  timed_assessments: 'Timed assessments',
  personalization: 'Learning saved to your account',
  resumes: 'Resume Studio',
  jobtrace: 'Job Tracker',
  auto_apply: 'AI Apply',
  code_execution: 'Hosted code runs and verification',
  company_loops: 'Mid & Senior company loops & drills',
  depth_rooms: 'Depth Rooms',
};

export const FALLBACK_PLANS: BillingPlan[] = [];

export function fetchBillingPlans(): Promise<PlatformResult<BillingPlansResponse>> {
  return platformFetchResult<BillingPlansResponse>('/api/billing/plans');
}

export {
  createCheckoutAttemptKey,
  effectivePlanId,
  entitlementsFor,
  hasFeature,
  minPlanForFeature,
  normalizePlanId,
  openBillingPortal,
  planDisplayName,
  startCheckout,
};
