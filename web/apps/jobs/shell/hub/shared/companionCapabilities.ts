import { isSafeHttpUrl } from '@jobs/lib/utils/url';

/**
 * Pure helpers for the Companion bridge, kept out of `useCompanionBridge` so
 * tests that mock the hook's module still get the real feature checks.
 */

/** Features a Companion build announces in its `ping` reply (0.7.0+); older builds announce none. */
export type CompanionCapability =
  | 'openJob'
  | 'companionStats'
  | 'themeSync'
  | 'followUpSync'
  | 'fastTrack'
  | 'captureMode'
  | 'jobSites'
  | 'personClipper';

/** What Companion does with a new job the member opens: asks about it, or adds it. */
export type CompanionCaptureChoice = 'ask' | 'automatic';
/** 'manual' until the member chooses: Companion then checks a page only when it is opened there. */
export type CompanionCaptureMode = CompanionCaptureChoice | 'manual';

/** Rich job/application handoff sent when launching a role from Linear Jobs into the Side Panel. */
export interface CompanionJobHandoff {
  jobId?: string | undefined;
  applicationId?: string | undefined;
  title?: string | undefined;
  company?: string | undefined;
  employmentType?: string | undefined;
  contractType?: string | undefined;
  resumeId?: string | undefined;
  tab?: 'job' | 'apply' | 'track' | 'settings' | undefined;
  openFastTrack?: boolean | undefined;
}

/** The search the Companion's Home puts into the member's own job sites. */
export interface CompanionSiteSearch {
  role: string;
  place: string;
}

/** What the side panel shows when it opens; the last tab when left out. */
export interface CompanionPanelHandoff {
  tab: 'home';
  search?: CompanionSiteSearch | undefined;
}

/** The Companion's week from its local activity log (Monday–Sunday, local time). */
export interface CompanionWeekStats {
  weekApplied: number;
  weeklyGoal: number;
  appliedToday: number;
  streak: number;
  followUpsDue: number;
  snippets: number;
  outbox: number;
}

interface CompanionCapabilityState {
  installed: boolean;
  connected: boolean;
  capabilities?: readonly string[];
}

/** True when the Companion in this Chrome announced `capability`. */
export function companionCan(
  state: Pick<CompanionCapabilityState, 'capabilities'>,
  capability: CompanionCapability,
): boolean {
  return Array.isArray(state.capabilities) && state.capabilities.includes(capability);
}

/** True when the paired Companion can open `url` in its side panel. */
export function companionCanOpenJob(
  state: CompanionCapabilityState,
  url: string | null | undefined,
): boolean {
  return state.installed && state.connected && companionCan(state, 'openJob') && isSafeHttpUrl(url);
}

/** Encodes a résumé + optional variant into the Companion's `resumeId::variantId` handoff format. */
export function encodeCompanionResumeId(
  resumeId: string | null | undefined,
  variantId?: string | null | undefined,
): string | undefined {
  const base = resumeId?.trim();
  if (!base) return undefined;
  const variant = variantId?.trim();
  if (!variant || base.includes('::')) return base;
  return `${base}::${variant}`;
}

/** Builds a Companion handoff payload from a posting and optional tracker application. */
export function jobCompanionHandoff(
  job: {
    id: string;
    title: string;
    companyName: string;
    employmentType?: string | undefined;
    contractType?: string | undefined;
  },
  application?: {
    id?: string | undefined;
    resumeId?: string | null | undefined;
    resumeVariantId?: string | null | undefined;
  } | null,
  opts?: {
    tab?: CompanionJobHandoff['tab'];
    resumeId?: string | null | undefined;
    fallbackResumeId?: string | null | undefined;
  },
): CompanionJobHandoff {
  return {
    jobId: job.id,
    applicationId: application?.id,
    title: job.title,
    company: job.companyName,
    employmentType: job.employmentType,
    contractType: job.contractType,
    resumeId:
      opts?.resumeId ||
      encodeCompanionResumeId(application?.resumeId, application?.resumeVariantId) ||
      opts?.fallbackResumeId ||
      undefined,
    tab: opts?.tab,
  };
}

/** True for an unmodified primary click (lets Cmd/Ctrl/Shift/middle-click open a plain new tab). */
export function isPlainPrimaryClick(event: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * The `openJob` message. A Companion that supports `openJob` handoffs also gets
 * the application and catalog job ids at the top level: it files a capture from
 * the opened tab under that application only when it is the same posting (same
 * URL, same catalog job, or the same company and title after a hop to the
 * employer's own apply site), so the handoff always carries title and company.
 * Only `openFastTrack` is gated on the `fastTrack` capability.
 */
export function openJobPayload(
  url: string,
  handoff: CompanionJobHandoff | undefined,
  capabilities: readonly string[],
): Record<string, unknown> {
  const supportsHandoff = capabilities.includes('openJob') || capabilities.includes('fastTrack');
  if (!handoff || !supportsHandoff) return { url };
  const text = (value: string | undefined) => value?.trim() || undefined;
  const applicationId = text(handoff.applicationId);
  const catalogJobId = text(handoff.jobId);
  const normalizedHandoff: CompanionJobHandoff = {
    ...handoff,
    title: text(handoff.title) ?? '',
    company: text(handoff.company) ?? '',
  };
  if (!capabilities.includes('fastTrack')) {
    delete normalizedHandoff.openFastTrack;
  }
  return {
    url,
    handoff: normalizedHandoff,
    ...(applicationId ? { applicationId } : {}),
    ...(catalogJobId ? { catalogJobId } : {}),
  };
}

/** The app's resolved theme: Learn marks dark mode with `.dark` on <html>. */
export function resolvedAppTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

/**
 * Opens a posting with the Companion, or in a plain new tab when it can't.
 * Call it straight from a click handler so the side panel keeps the gesture.
 */
export async function openJobWithCompanion(
  openJob: (url: string, handoff?: CompanionJobHandoff) => Promise<boolean>,
  url: string,
  handoff?: CompanionJobHandoff,
): Promise<boolean> {
  const opened = await openJob(url, handoff);
  if (!opened && typeof window !== 'undefined' && isSafeHttpUrl(url)) {
    window.open(url, '_blank', 'noopener');
  }
  return opened;
}
