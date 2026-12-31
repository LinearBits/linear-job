import {
  isArcadeConfigured,
  platformFetchStatus,
  resetPlatformConfiguredCache as resetSharedConfiguredCache,
  type SchemaRequestInit,
} from '@linearbits/shared/api/client';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';

export type UsageLimitDenial = {
  error?: string;
  reason?: string;
  key?: string;
  limit?: number;
  remaining?: number;
  period?: string;
  min_plan?: string;
  feature?: string;
  resets_at?: string;
};

export type PlatformResult<T> =
  | { ok: true; status: number; data: T | null }
  | {
      ok: false;
      status: number;
      error: string;
      reason?: 'audience-changed' | 'deadline-exceeded' | 'aborted' | 'network';
      details?: { cost?: number; balance?: number };
      usageLimit?: UsageLimitDenial;
      retryAfterMs?: number;
      code?: string;
      requestId?: string;
      fields?: Record<string, unknown>;
      bodyMessage?: string;
    };

export type PlatformFetchInit<T = unknown> = SchemaRequestInit<T> & {
  auth?: boolean;
  retry?: boolean | number;
  timeoutMs?: number;
  readBody?: boolean;
};

interface AudienceState {
  audience: string;
  version: number;
}

const AUDIENCE_TOKEN = createRuntimeToken<AudienceState>('standalone/platformClient/audience');

function audienceState(runtime: AppRuntime = currentAppRuntime()): AudienceState {
  return runtime.get(AUDIENCE_TOKEN, () => ({ audience: 'anon', version: 0 }));
}

export function setPlatformFetchAudience(
  audience: string,
  options?: { confirmsSpeculation?: boolean; runtime?: AppRuntime },
): void {
  const st = audienceState(options?.runtime);
  const next = audience.trim() || 'anon';
  if (st.audience !== next) {
    st.audience = next;
    st.version += 1;
  }
}

export function getPlatformFetchAudience(runtime: AppRuntime = currentAppRuntime()): string {
  return audienceState(runtime).audience;
}

export function getPlatformFetchAudienceKey(runtime: AppRuntime = currentAppRuntime()): string {
  const st = audienceState(runtime);
  return `${st.audience}:${st.version}`;
}

export function isPlatformConfigured(_runtime: AppRuntime = currentAppRuntime()): Promise<boolean> {
  return isArcadeConfigured();
}

export function resetPlatformConfiguredCache(_runtime: AppRuntime = currentAppRuntime()): void {
  resetSharedConfiguredCache();
}

export { isArcadeConfigured };

export function platformRefusalWords(
  failure: Extract<PlatformResult<unknown>, { ok: false }>,
): string | undefined {
  if (failure.status < 400) return undefined;
  if (failure.status === 503) return failure.bodyMessage;
  if (failure.status >= 500 && failure.status !== 501) return undefined;
  return failure.error.startsWith('Request failed (') ? undefined : failure.error;
}

export async function platformFetchResult<T>(
  path: string,
  init: PlatformFetchInit<T> = {},
): Promise<PlatformResult<T>> {
  const { auth, retry: _retry, timeoutMs: _timeout, readBody: _readBody, ...rest } = init;
  const reqInit: SchemaRequestInit<T> = {
    ...rest,
    credentials: rest.credentials ?? (auth === false ? 'omit' : 'include'),
  };
  const res = await platformFetchStatus<T>(path, reqInit);
  if (res.ok) {
    return { ok: true, status: res.status, data: res.data };
  }
  return {
    ok: false,
    status: res.status,
    error: res.error,
    ...(res.code ? { code: res.code } : {}),
  };
}

export async function platformFetch<T>(
  path: string,
  init: PlatformFetchInit<T> = {},
): Promise<T | null> {
  const res = await platformFetchResult<T>(path, init);
  return res.ok ? res.data : null;
}
