import type { JobsKpis } from './jobsAdminApi';
import { countLabel } from '@/lib/utils/plural';

export type JobsTab = 'overview' | 'outbox' | 'employers' | 'extension' | 'settings' | 'ai';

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
  /** Where the operator resolves it. */
  action?: { kind: 'tab'; tab: JobsTab; params?: Record<string, string>; label: string };
};

/**
 * What needs an operator now, worst first. Every item names where it is
 * resolved, so the overview reads as a to-do list rather than a wall of numbers.
 */
export function attentionItems(kpis: JobsKpis): AttentionItem[] {
  const items: AttentionItem[] = [];
  const { outbox, employers } = kpis;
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
  return items;
}
