import type { JobsKpis, WorkerLoop } from './jobsAdminApi';
import { countLabel } from '@/lib/utils/plural';

/** The scheduled full sweep of curated boards (`JOBTRACE_POLL_HOURS`, default 2h). */
const DEFAULT_POLL_INTERVAL_MINUTES = 120;

export type JobsTab =
  'overview' | 'sources' | 'moderation' | 'outbox' | 'employers' | 'extension' | 'settings' | 'ai';

/** A console path into this module: `/admin/jobs?tab=outbox&kind=forward`. */
export function tabHref(tab: JobsTab, params: Record<string, string> = {}): string {
  const qs = new URLSearchParams(tab === 'overview' ? params : { tab, ...params });
  const text = qs.toString();
  return text ? `/admin/jobs?${text}` : '/admin/jobs';
}

type AttentionTone = 'bad' | 'warn' | 'info';

export type AttentionItem = {
  id: string;
  tone: AttentionTone;
  title: string;
  detail: string;
  /** Where the operator resolves it: a tab (with its filter) or the Poll now action. */
  action?:
    | { kind: 'tab'; tab: JobsTab; params?: Record<string, string>; label: string }
    | { kind: 'poll' };
};

/** Minutes between scheduled polls, from the ATS loop when the worker reports one. */
export function pollIntervalMinutes(loops: readonly WorkerLoop[] | null): number {
  const ats = loops?.find((loop) => loop.label === 'ATS');
  return ats && ats.intervalSec > 0 ? ats.intervalSec / 60 : DEFAULT_POLL_INTERVAL_MINUTES;
}

export type PollFreshness = { tone: 'good' | 'warn' | 'bad'; label: string };

/**
 * How fresh the catalog is. Late is past 1.5 scheduled intervals (one missed
 * sweep), stale past 3 (the worker is not running or every board fails).
 */
export function pollFreshness(staleMinutes: number | null, intervalMinutes: number): PollFreshness {
  if (staleMinutes === null) return { tone: 'bad', label: 'Never polled' };
  const label = `${formatMinutes(staleMinutes)} ago`;
  if (staleMinutes > intervalMinutes * 3) return { tone: 'bad', label };
  if (staleMinutes > intervalMinutes * 1.5) return { tone: 'warn', label };
  return { tone: 'good', label };
}

function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  const hours = m / 60;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round(hours / 24)} days`;
}

export function formatInterval(seconds: number): string {
  if (seconds <= 0) return '—';
  return `every ${formatMinutes(seconds / 60)}`;
}

/**
 * What needs an operator now, worst first. Every item names where it is
 * resolved, so the overview reads as a to-do list rather than a wall of numbers.
 */
export function attentionItems(
  kpis: JobsKpis,
  loops: readonly WorkerLoop[] | null,
): AttentionItem[] {
  const items: AttentionItem[] = [];
  const interval = pollIntervalMinutes(loops);
  const freshness = pollFreshness(kpis.catalog.pollStaleMinutes, interval);
  if (freshness.tone !== 'good') {
    items.push({
      id: 'poll',
      tone: freshness.tone,
      title:
        kpis.catalog.pollStaleMinutes === null
          ? 'No board has been polled yet'
          : `Last board poll was ${freshness.label}`,
      detail: `Boards are swept every ${formatMinutes(interval)}. A late sweep means new roles are missing from search and alerts.`,
      action: { kind: 'poll' },
    });
  }
  if (kpis.catalog.pollFailedBoards > 0) {
    items.push({
      id: 'board-failures',
      tone: 'warn',
      title: `Last poll failed on ${countLabel(kpis.catalog.pollFailedBoards, 'board')}`,
      detail:
        'Check the affected providers in Sources. Other boards may still be polling successfully.',
      action: { kind: 'tab', tab: 'sources', params: { status: 'failed' }, label: 'Review boards' },
    });
  }
  if (loops !== null && loops.length === 0) {
    items.push({
      id: 'worker',
      tone: 'warn',
      title: 'Background ingest is not running in this API process',
      detail:
        'No poll loop has registered, so boards refresh only when an operator presses Poll now. Check that the Jobs workers are enabled on this service.',
    });
  }
  const { outbox, employers, catalog } = kpis;
  if (outbox.emailApplyNeedsReview > 0) {
    items.push({
      id: 'email-apply',
      tone: 'bad',
      title: `${countLabel(outbox.emailApplyNeedsReview, 'email application')} waiting for a decision`,
      detail:
        'The member does not know whether the employer received it. Resolve each as sent or not sent.',
      action: { kind: 'tab', tab: 'outbox', params: { kind: 'email_apply' }, label: 'Resolve' },
    });
  }
  if (outbox.notificationDead > 0) {
    items.push({
      id: 'notification-dead',
      tone: 'bad',
      title: `${countLabel(outbox.notificationDead, 'notification email')} dead-lettered`,
      detail: 'The mailer gave up after 12 attempts. Read the error, fix the cause, then retry.',
      action: { kind: 'tab', tab: 'outbox', params: { kind: 'notification' }, label: 'Review' },
    });
  }
  if (outbox.forwardStuck > 0) {
    items.push({
      id: 'forward-stuck',
      tone: 'warn',
      title: `${countLabel(outbox.forwardStuck, 'personal forward')} stuck`,
      detail: 'Recruiter mail still undelivered to the member after 6 attempts.',
      action: { kind: 'tab', tab: 'outbox', params: { kind: 'forward' }, label: 'Review' },
    });
  }
  if (employers.manualPending > 0) {
    items.push({
      id: 'employers',
      tone: 'warn',
      title: `${countLabel(employers.manualPending, 'employer')} waiting for verification`,
      detail: 'They asked for a manual check of their company domain.',
      action: { kind: 'tab', tab: 'employers', label: 'Review' },
    });
  }
  if (catalog.unclassified > 0) {
    items.push({
      id: 'unclassified',
      tone: 'info',
      title: `${countLabel(catalog.unclassified, 'visible role')} without a role category`,
      detail:
        'The classifier has not filed them yet, so role filters and counts leave them out until the next sweep.',
    });
  }
  if (catalog.hiddenNotIT > 0) {
    items.push({
      id: 'moderation',
      tone: 'info',
      title: `${countLabel(catalog.hiddenNotIT, 'posting')} hidden as not a tech role`,
      detail: 'Spot-check the queue for postings the classifier got wrong.',
      action: { kind: 'tab', tab: 'moderation', label: 'Open queue' },
    });
  }
  return items;
}
