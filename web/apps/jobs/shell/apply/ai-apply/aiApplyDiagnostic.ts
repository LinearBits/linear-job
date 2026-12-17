import type { AIApplyRun } from './aiApplyApi';

/** Sanitized origin+path without tracking query params or secrets. */
function safeDiagnosticUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return rawUrl || 'n/a';
  }
}

/** Structured diagnostic string copied from AIApplyRunInspector for bug triage. */
export function formatRunDiagnosticBundle(run: AIApplyRun, fallbackCauseLabel: string): string {
  const attempts = run.totalAttempts ?? run.attempts;
  return [
    `Run: ${run.id}`,
    `Role: ${run.jobTitle || 'Untitled'} @ ${run.jobCompany || 'Employer'}`,
    `Channel: ${run.channel} (${run.origin || 'manual'}) · Attempts: ${attempts}`,
    `Status: ${run.status}`,
    `Reason: ${run.reason || fallbackCauseLabel || 'n/a'}`,
    `Site: ${run.siteKey || run.atsProvider || run.channel}`,
    `URL: ${safeDiagnosticUrl(run.applyUrl)}`,
    `Updated: ${run.updatedAt || run.queuedAt || 'n/a'}`,
    `Steps: ${run.steps.map((s) => `${s.step}(${s.detail || ''})`).join(' -> ') || 'none'}`,
  ].join(' | ');
}
