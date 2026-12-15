import { getUserSettings, mergeSettingsNamespace } from '@/platform/api/userSettingsApi';

/**
 * Jobs preferences on the shared `profiles.settings` blob.
 *
 * Learn owns the blob's top-level keys (appearance, learn profile, memory
 * alphabet, …), so every Jobs setting lives under the single {@link JOBS_SETTINGS_KEY}
 * namespace. Reads and writes go through Learn's settings client, which
 * serializes this tab's writes with Learn's own, re-reads the namespace right
 * before each write and sends its revision so another tab's write is merged
 * rather than overwritten.
 */
export const JOBS_SETTINGS_KEY = 'jobs';

export interface JobsSettings {
  /** Board saved-search presets kept for accounts without server saved searches. */
  savedSearches?: unknown[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNamespace(raw: unknown): JobsSettings {
  if (!isRecord(raw)) return {};
  return Array.isArray(raw.savedSearches) ? { savedSearches: raw.savedSearches } : {};
}

function searchId(value: unknown): string | null {
  return isRecord(value) && typeof value.id === 'string' ? value.id : null;
}

/** The Jobs namespace of the signed-in account's settings; `null` when it cannot be read. */
export async function getJobsSettings(): Promise<JobsSettings | null> {
  const read = await getUserSettings();
  if (!read.ok) return null;
  return readNamespace(isRecord(read.data) ? read.data[JOBS_SETTINGS_KEY] : undefined);
}

/**
 * Merge `patch` into the Jobs namespace. A failed read aborts the write: the
 * namespace is replaced whole on PUT, so writing only the patch would drop the
 * other Jobs keys.
 */
export async function mergeJobsSettings(patch: JobsSettings): Promise<JobsSettings | null> {
  const saved = await mergeSettingsNamespace(JOBS_SETTINGS_KEY, (current) => ({
    ...(isRecord(current) ? current : {}),
    ...patch,
  }));
  return saved ? readNamespace(saved[JOBS_SETTINGS_KEY]) : null;
}

/**
 * Drop presets that now live on as the account's saved searches. Left here,
 * the next sign-in pulls them back onto the device and re-creates any the
 * member has since deleted.
 */
export async function removeJobsSavedSearches(ids: ReadonlySet<string>): Promise<boolean> {
  const saved = await mergeSettingsNamespace(JOBS_SETTINGS_KEY, (current) => {
    const namespace = isRecord(current) ? current : {};
    if (!Array.isArray(namespace.savedSearches)) return namespace;
    const kept = namespace.savedSearches.filter((row) => !ids.has(searchId(row) ?? ''));
    return { ...namespace, savedSearches: kept };
  }).catch(() => null);
  return saved !== null;
}
