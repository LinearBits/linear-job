import { isSafeHttpUrl } from '@jobs/lib/utils/url';

/**
 * Pure helpers for the Companion bridge, kept out of `useCompanionBridge` so
 * tests that mock the hook's module still get the real feature checks.
 */

/** Features a Companion build announces in its `ping` reply (0.7.0+); older builds announce none. */
export type CompanionCapability =
  'openJob' | 'companionStats' | 'themeSync' | 'followUpSync' | 'fastTrack' | 'personClipper';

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
