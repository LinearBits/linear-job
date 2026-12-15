import {
  platformAuthRequest,
  platformFetchStatus,
  type FetchResult,
} from '@linearbits/shared/api/client';

export type PacingMode = 'manual' | 'hybrid' | 'auto';

export interface PacingModeLimits {
  mode: PacingMode;
  dailyMax: number;
  hourlyMax: number;
  perSiteDailyMax: number;
  minGapSeconds: number;
  queueMax: number;
}

export interface PacingSitePolicy {
  siteMinGapSeconds: number;
  siteMaxRunning: number;
  providerMaxRunning: number;
  captchaCooldownMins: number;
  maxCooldownMins: number;
}

export interface PacingConfig {
  modes: Record<PacingMode, PacingModeLimits>;
  site: PacingSitePolicy;
}

export interface SiteCooldown {
  siteKey: string;
  until: string;
  reason: string;
  strikes: number;
  lastStrikeAt: string;
}

export interface AdminPacingResponse {
  config: PacingConfig;
  defaults: PacingConfig;
  cooldowns: SiteCooldown[];
}

const PATH = '/api/jobs/admin/ai-apply/pacing';

export function fetchAIApplyPacing(): Promise<FetchResult<AdminPacingResponse>> {
  return platformFetchStatus<AdminPacingResponse>(PATH);
}

export function saveAIApplyPacing(config: PacingConfig): Promise<FetchResult<AdminPacingResponse>> {
  return platformAuthRequest<AdminPacingResponse>(PATH, {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export function clearAIApplyCooldown(siteKey: string): Promise<FetchResult<{ cleared: string }>> {
  return platformAuthRequest<{ cleared: string }>(`${PATH}/clear-cooldown`, {
    method: 'POST',
    body: JSON.stringify({ siteKey }),
  });
}
