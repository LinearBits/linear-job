import { safeLocalStorage } from '@/lib/persistence/safeStorage';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';

export type StorageKey = string;
export type StorageValidator<T> = (value: unknown) => value is T;

export interface StorageWriteFailure {
  key: string;
  reason: 'quota' | 'security' | 'unknown';
}

interface MonitorState {
  lastFailure: StorageWriteFailure | null;
}

const MONITOR_TOKEN = createRuntimeToken<MonitorState>('standalone/storage/writeMonitor');

function monitorState(runtime: AppRuntime = currentAppRuntime()): MonitorState {
  return runtime.get(MONITOR_TOKEN, () => ({ lastFailure: null }));
}

export function readStorageText(key: StorageKey, fallback: string | null = null): string | null {
  try {
    const val = safeLocalStorage()?.getItem(key);
    return val == null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function readStorageJson<T>(
  key: StorageKey,
  fallback: T,
  validate?: StorageValidator<T> | undefined,
): T {
  try {
    const raw = safeLocalStorage()?.getItem(key);
    if (raw == null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (validate && !validate(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writeStorageJson(key: StorageKey, value: unknown): boolean {
  try {
    safeLocalStorage()?.setItem(key, JSON.stringify(value));
    monitorState().lastFailure = null;
    return true;
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const reason: StorageWriteFailure['reason'] =
      name === 'QuotaExceededError'
        ? 'quota'
        : name === 'SecurityError'
          ? 'security'
          : 'unknown';
    monitorState().lastFailure = { key, reason };
    return false;
  }
}

export function removeStorageValue(key: StorageKey): void {
  try {
    safeLocalStorage()?.removeItem(key);
  } catch {
    // ignore storage removal errors
  }
}

export function getLastStorageWriteFailure(): StorageWriteFailure | null {
  return monitorState().lastFailure;
}

export function installStorageWriteMonitor(): () => void {
  return () => {};
}

export function resetStorageWriteFailuresForTests(): void {
  monitorState().lastFailure = null;
}
