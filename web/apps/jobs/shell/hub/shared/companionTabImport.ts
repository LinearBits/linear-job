import { isSafeHttpUrl } from '@jobs/lib/utils/url';

/**
 * "Import jobs from an open tab" over the Companion bridge: the extension lists
 * the member's job tabs (title and host only), scans the one they pick with a
 * catalog-match preview, and saves the picks through its offline queue.
 * Everything here reads the extension's replies defensively.
 */

/** Bridge commands a Companion must announce before the import is offered. */
export const TAB_IMPORT_CAPABILITIES = ['listJobTabs', 'scanTabJobs', 'importJobs'] as const;

const MAX_TABS = 20;
const MAX_JOBS = 200;
const MAX_URL = 2048;

export interface CompanionJobTab {
  id: number;
  title: string;
  host: string;
}

export interface ScannedTabJob {
  key: string;
  canonicalUrl: string;
  url: string;
  ats: string;
  externalId: string;
  title: string;
  company: string;
  location: string;
  description?: string;
  catalogJobId?: string;
}

export interface ScannedJobMatch {
  key: string;
  /** Found in the LinearBits Jobs catalog. */
  matched: boolean;
  confidence: string;
  catalogJobId?: string;
  /** The catalog posting's state (for example `closed`), when matched. */
  postingStatus?: string;
  /** The member's tracker stage for this posting, or `untracked`. */
  status: string;
}

export interface TabScan {
  host: string;
  jobs: ScannedTabJob[];
  /** By job key. */
  matches: ReadonlyMap<string, ScannedJobMatch>;
}

export interface TabImportResult {
  savedCount: number;
  skipped: number;
  /** Picks not saved because the Companion's offline queue was full. */
  remaining: number;
  error: string | null;
}

interface TabImportState {
  installed: boolean;
  connected: boolean;
  capabilities?: readonly string[];
}

/** True when this Chrome's Companion is paired here and can list, scan and import tabs. */
export function companionCanImportTabs(state: TabImportState): boolean {
  const caps = Array.isArray(state.capabilities) ? state.capabilities : [];
  return (
    state.installed &&
    state.connected &&
    TAB_IMPORT_CAPABILITIES.every((capability) => caps.includes(capability))
  );
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function httpUrl(value: unknown): string {
  const url = typeof value === 'string' ? value.trim() : '';
  return url.length <= MAX_URL && isSafeHttpUrl(url) ? url : '';
}

export function parseJobTabs(data: unknown): CompanionJobTab[] {
  const raw = record(data)?.tabs;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const tabs: CompanionJobTab[] = [];
  for (const item of raw) {
    const tab = record(item);
    const id = tab?.id;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || seen.has(id)) continue;
    const host = text(tab?.host, 253);
    if (!host) continue;
    seen.add(id);
    tabs.push({ id, host, title: text(tab?.title, 120) || host });
    if (tabs.length >= MAX_TABS) break;
  }
  return tabs;
}

function parseJob(raw: unknown): ScannedTabJob | null {
  const job = record(raw);
  if (!job) return null;
  const canonicalUrl = httpUrl(job.canonicalUrl) || httpUrl(job.url);
  const title = text(job.title, 260);
  if (!canonicalUrl || !title) return null;
  const description = text(job.description, 2000);
  const catalogJobId = text(job.catalogJobId, 80);
  return {
    key: text(job.key, 2000) || canonicalUrl,
    canonicalUrl,
    url: httpUrl(job.url) || canonicalUrl,
    ats: text(job.ats, 40) || 'generic',
    externalId: text(job.externalId, 200),
    title,
    company: text(job.company, 200),
    location: text(job.location, 160),
    ...(description ? { description } : {}),
    ...(catalogJobId ? { catalogJobId } : {}),
  };
}

function parseMatch(raw: unknown): ScannedJobMatch | null {
  const match = record(raw);
  const key = text(match?.key, 2000);
  if (!match || !key) return null;
  const catalogJobId = text(match.catalogJobId, 80);
  const postingStatus = text(match.postingStatus, 20);
  return {
    key,
    matched: match.matched === true,
    confidence: text(match.confidence, 20) || 'none',
    ...(catalogJobId ? { catalogJobId } : {}),
    ...(postingStatus ? { postingStatus } : {}),
    status: text(match.status, 24) || 'untracked',
  };
}

export function parseTabScan(data: unknown): TabScan {
  const body = record(data);
  const jobs: ScannedTabJob[] = [];
  const keys = new Set<string>();
  for (const raw of Array.isArray(body?.jobs) ? body.jobs : []) {
    const job = parseJob(raw);
    if (!job || keys.has(job.key)) continue;
    keys.add(job.key);
    jobs.push(job);
    if (jobs.length >= MAX_JOBS) break;
  }
  const matches = new Map<string, ScannedJobMatch>();
  for (const raw of Array.isArray(body?.matches) ? body.matches : []) {
    const match = parseMatch(raw);
    if (match && keys.has(match.key) && !matches.has(match.key)) matches.set(match.key, match);
  }
  return { host: text(record(body?.tab)?.host, 253), jobs, matches };
}

export function parseTabImportResult(data: unknown): TabImportResult {
  const body = record(data);
  return {
    savedCount: count(body?.savedCount),
    skipped: count(body?.skipped),
    remaining: count(body?.remaining),
    error: text(body?.error, 300) || null,
  };
}

/** A job is picked by default when the member does not track it yet. */
export function pickedByDefault(match: ScannedJobMatch | undefined): boolean {
  return !match || match.status === 'untracked';
}

/** The picked jobs as `importJobs` takes them, linked to the catalog posting each matched. */
export function importPayload(scan: TabScan, picked: ReadonlySet<string>): ScannedTabJob[] {
  return scan.jobs
    .filter((job) => picked.has(job.key))
    .map((job) => {
      const catalogJobId = scan.matches.get(job.key)?.catalogJobId ?? job.catalogJobId;
      return catalogJobId ? { ...job, catalogJobId } : job;
    });
}

/** One line for the toast after an import. */
export function tabImportSummary(result: TabImportResult): {
  message: string;
  tone: 'good' | 'info' | 'bad';
} {
  const saved = `Saved ${result.savedCount} ${result.savedCount === 1 ? 'job' : 'jobs'}`;
  const parts = [saved];
  if (result.skipped) parts.push(`skipped ${result.skipped}`);
  if (result.remaining) parts.push(`${result.remaining} not saved yet`);
  return {
    message: `${parts.join(', ')}.`,
    tone: result.savedCount > 0 ? 'good' : result.error ? 'bad' : 'info',
  };
}
