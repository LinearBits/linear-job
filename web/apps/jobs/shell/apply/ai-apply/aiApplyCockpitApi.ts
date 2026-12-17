import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { AIApplyReadiness, AIApplyReadinessItem, AIApplyRun } from './aiApplyApi';
export type { AIApplyReadiness, AIApplyReadinessItem };

const BASE = '/api/jobs/ai-apply';

export type AIApplyAnalyticsWindow = '7d' | '30d' | 'all';

export interface AIApplyFunnel {
  totalRuns: number;
  queued: number;
  running: number;
  needsUser: number;
  submitted: number;
  failed: number;
  canceled: number;
  replies: number;
  interviews: number;
  offers: number;
}

export interface AIApplyRates {
  submitRate: number;
  replyRate: number;
  interviewRate: number;
  offerRate: number;
}

export interface AIApplyDailyPoint {
  date: string;
  submitted: number;
  failed: number;
  needsUser: number;
  queued: number;
}

export interface AIApplyATSBreakdown {
  atsProvider: string;
  label: string;
  total: number;
  submitted: number;
  failed: number;
  needsUser: number;
  successRate: number;
  avgSeconds?: number;
}

export interface AIApplyBlockerCount {
  reason: string;
  label: string;
  count: number;
}

export interface AIApplyAnalytics {
  window: AIApplyAnalyticsWindow;
  funnel: AIApplyFunnel;
  rates: AIApplyRates;
  avgSubmitSeconds?: number;
  estimatedMinutesSaved: number;
  dailyVelocity: AIApplyDailyPoint[];
  byAts: AIApplyATSBreakdown[];
  topBlockers: AIApplyBlockerCount[];
}

export type AIApplyBatchAction = 'cancel' | 'retry' | 'prioritize';

export interface AIApplyBatchFailure {
  id: string;
  error: string;
}

export interface AIApplyBatchResponse {
  action: AIApplyBatchAction;
  succeeded: string[];
  failed: AIApplyBatchFailure[];
  runs: AIApplyRun[];
}

/** Fetches per-member conversion funnel, velocity, ATS pass rates, and blockers. */
export async function getAIApplyAnalytics(
  window: AIApplyAnalyticsWindow = '30d',
  signal?: AbortSignal,
): Promise<AIApplyAnalytics> {
  return apiRequestOrThrow<AIApplyAnalytics>(
    `${BASE}/analytics?window=${encodeURIComponent(window)}`,
    signal ? { signal } : {},
  );
}

/** Fetches the lightweight inline launch-readiness checklist. */
export async function getAIApplyReadiness(signal?: AbortSignal): Promise<AIApplyReadiness> {
  return apiRequestOrThrow<AIApplyReadiness>(`${BASE}/readiness`, signal ? { signal } : {});
}

/** Runs a bulk cancel, retry, or prioritize action across up to 50 runs. */
export async function batchAIApplyRuns(
  action: AIApplyBatchAction,
  runIds: string[],
): Promise<AIApplyBatchResponse> {
  return apiRequestOrThrow<AIApplyBatchResponse>(`${BASE}/runs/batch`, {
    method: 'POST',
    body: JSON.stringify({ action, runIds }),
  });
}
