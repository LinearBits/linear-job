import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import {
  getPlatformFetchAudienceKey,
  platformFetchResult,
  type PlatformResult,
} from './platformClient';

export interface UserSettings {
  theme?: 'dark' | 'light';
  themePreset?: string;
  palette?: 'default' | 'cb';
  density?: 'compact' | 'ultra' | 'spacious';
  jobs?: unknown;
  settingsRevisions?: Record<string, number>;
  [key: string]: unknown;
}

export type ExpectedSettingsRevisions = Record<string, number>;

const SETTINGS_PATH = '/api/profiles/me/settings';
const USER_SETTINGS_CACHE_TTL_MS = 5_000;

interface UserSettingsRuntimeState {
  readonly pendingGets: Map<string, Promise<PlatformResult<UserSettings>>>;
  readonly resolvedGets: Map<string, { fetchedAt: number; result: PlatformResult<UserSettings> }>;
  writeEpoch: number;
  mergeQueue: Promise<unknown>;
}

const USER_SETTINGS_TOKEN = createRuntimeToken<UserSettingsRuntimeState>(
  'standalone/userSettingsApi',
);

function settingsState(runtime: AppRuntime = currentAppRuntime()): UserSettingsRuntimeState {
  return runtime.get(USER_SETTINGS_TOKEN, (rt) => {
    const st: UserSettingsRuntimeState = {
      pendingGets: new Map(),
      resolvedGets: new Map(),
      writeEpoch: 0,
      mergeQueue: Promise.resolve(),
    };
    rt.onAccountReset(() => {
      st.pendingGets.clear();
      st.resolvedGets.clear();
      st.writeEpoch += 1;
      st.mergeQueue = Promise.resolve();
    });
    return st;
  });
}

export function invalidateUserSettingsCache(runtime: AppRuntime = currentAppRuntime()): void {
  const st = settingsState(runtime);
  st.writeEpoch += 1;
  st.pendingGets.clear();
  st.resolvedGets.clear();
}

export function getUserSettings(
  runtime: AppRuntime = currentAppRuntime(),
): Promise<PlatformResult<UserSettings>> {
  const st = settingsState(runtime);
  const key = getPlatformFetchAudienceKey(runtime);
  const cached = st.resolvedGets.get(key);
  if (cached && Date.now() - cached.fetchedAt < USER_SETTINGS_CACHE_TTL_MS) {
    return Promise.resolve(cached.result);
  }
  const pending = st.pendingGets.get(key);
  if (pending) return pending;
  const epoch = st.writeEpoch;
  const req = platformFetchResult<UserSettings>(SETTINGS_PATH)
    .then((res) => {
      if (res.ok && epoch === st.writeEpoch && getPlatformFetchAudienceKey(runtime) === key) {
        st.resolvedGets.set(key, { fetchedAt: Date.now(), result: res });
      }
      return res;
    })
    .finally(() => {
      if (st.pendingGets.get(key) === req) st.pendingGets.delete(key);
    });
  st.pendingGets.set(key, req);
  return req;
}

class UserSettingsWriteError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'UserSettingsWriteError';
  }
}

async function putUserSettings(
  settings: Partial<UserSettings>,
  expectedRevisions?: ExpectedSettingsRevisions,
  keepalive = false,
  runtime: AppRuntime = currentAppRuntime(),
): Promise<PlatformResult<UserSettings>> {
  const audience = getPlatformFetchAudienceKey(runtime);
  const st = settingsState(runtime);
  st.writeEpoch += 1;
  st.pendingGets.delete(audience);
  st.resolvedGets.delete(audience);
  const writeEpoch = st.writeEpoch;

  const res = await platformFetchResult<UserSettings>(SETTINGS_PATH, {
    method: 'PUT',
    body: JSON.stringify(expectedRevisions ? { ...settings, expectedRevisions } : settings),
    ...(keepalive ? { keepalive: true } : {}),
  });
  if (res.ok && writeEpoch === st.writeEpoch && getPlatformFetchAudienceKey(runtime) === audience) {
    st.resolvedGets.set(audience, { fetchedAt: Date.now(), result: res });
  }
  return res;
}

export function mergeUserSettingsResult(
  patch: Partial<UserSettings>,
  isCurrent: () => boolean = () => true,
  expectedRevisions?: ExpectedSettingsRevisions,
  runtime: AppRuntime = currentAppRuntime(),
): Promise<PlatformResult<UserSettings> | null> {
  const audience = getPlatformFetchAudienceKey(runtime);
  const execute = async () => {
    if (audience !== getPlatformFetchAudienceKey(runtime) || !isCurrent()) return null;
    return putUserSettings(patch, expectedRevisions, false, runtime);
  };
  const st = settingsState(runtime);
  const run = st.mergeQueue.then(execute);
  st.mergeQueue = run.catch(() => undefined);
  return run;
}

export function mergeUserSettings(
  patch: Partial<UserSettings>,
  isCurrent: () => boolean = () => true,
  expectedRevisions?: ExpectedSettingsRevisions,
  runtime: AppRuntime = currentAppRuntime(),
): Promise<UserSettings | null> {
  return mergeUserSettingsResult(patch, isCurrent, expectedRevisions, runtime).then((put) => {
    if (put === null) return null;
    if (!put.ok) {
      throw new UserSettingsWriteError(put.status, put.error || 'Could not save settings');
    }
    return put.data ?? null;
  });
}

export function mergeSettingsNamespace(
  namespace: string,
  updateOrPatch: ((current: unknown) => unknown) | Record<string, unknown>,
  runtime: AppRuntime = currentAppRuntime(),
): Promise<UserSettings | null> {
  const audience = getPlatformFetchAudienceKey(runtime);
  const execute = async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (audience !== getPlatformFetchAudienceKey(runtime)) return null;
      const read = await platformFetchResult<UserSettings>(SETTINGS_PATH, { cache: 'no-store' });
      if (!read.ok || !read.data || audience !== getPlatformFetchAudienceKey(runtime)) {
        return null;
      }
      const prevValue = read.data[namespace];
      const nextValue =
        typeof updateOrPatch === 'function'
          ? updateOrPatch(prevValue)
          : {
              ...(typeof prevValue === 'object' && prevValue !== null ? prevValue : {}),
              ...updateOrPatch,
            };
      const revision = read.data.settingsRevisions?.[namespace];
      const put = await putUserSettings(
        { [namespace]: nextValue },
        typeof revision === 'number' ? { [namespace]: revision } : undefined,
        false,
        runtime,
      );
      if (put.ok) return put.data ?? null;
      if (put.status !== 409) return null;
    }
    return null;
  };
  const st = settingsState(runtime);
  const run = st.mergeQueue.then(execute);
  st.mergeQueue = run.catch(() => undefined);
  return run;
}
