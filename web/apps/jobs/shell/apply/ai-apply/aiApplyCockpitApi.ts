import { apiRequestOrThrow } from '@jobs/platform/api/platformClient';
import type { AIApplyReadiness, AIApplyReadinessItem, AIApplyRun } from './aiApplyApi';
import { errorText, idGroups } from './aiApplyHelpers';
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

/**
 * Runs a bulk cancel, retry, or prioritize action, in as many requests as the
 * server's limit needs. Once one request worked, a later one that fails is
 * reported per run, so what already changed is never hidden.
 */
export async function batchAIApplyRuns(
  action: AIApplyBatchAction,
  runIds: string[],
): Promise<AIApplyBatchResponse> {
  const groups = idGroups(runIds);
  // Every prioritize request goes ahead of the whole queue, so the first runs go last.
  if (action === 'prioritize') groups.reverse();
  const total: AIApplyBatchResponse = { action, succeeded: [], failed: [], runs: [] };
  for (const [index, group] of groups.entries()) {
    try {
      const part = await apiRequestOrThrow<AIApplyBatchResponse>(`${BASE}/runs/batch`, {
        method: 'POST',
        body: JSON.stringify({ action, runIds: group }),
      });
      total.succeeded.push(...part.succeeded);
      total.failed.push(...part.failed);
      total.runs.push(...part.runs);
    } catch (err) {
      if (index === 0) throw err;
      const error = errorText(err, 'Could not update this application');
      total.failed.push(
        ...groups
          .slice(index)
          .flat()
          .map((id) => ({ id, error })),
      );
      break;
    }
  }
  return total;
}
