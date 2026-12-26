import { JOBS_PATHS } from '@jobs/jobsPaths';
import { trackerCardPath } from './applications/applicationText';
import type { JobsNotification } from '@jobs/lib/types/jobTypes';

export function parseBodyMetadata(body: string | undefined, prefix: string): string | null {
  if (!body) return null;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line.includes(':')) break;
    if (line.startsWith(prefix)) return line.slice(prefix.length).trim() || null;
  }
  return null;
}

export function aiApplyNotificationHref(notification: JobsNotification): string {
  const run = parseBodyMetadata(notification.body, 'ai-apply-run:');
  if (run) {
    const params = new URLSearchParams({ run });
    if (!notification.title.startsWith('AI Apply needs you:')) params.set('view', 'activity');
    return `${JOBS_PATHS.applyAI}?${params}`;
  }
  if (notification.title === 'AI Apply is waiting') return `${JOBS_PATHS.applyAI}?view=setup`;
  if (notification.title.startsWith('AI Apply could not queue:') && notification.applicationId) {
    return trackerCardPath(notification.applicationId);
  }
  return `${JOBS_PATHS.applyAI}?view=activity`;
}

export function displayNotificationBody(body: string | undefined): string {
  if (!body) return '';
  return body
    .split('\n')
    .filter((line) => !/^(mail-thread|interview-event|ai-apply-run):/.test(line.trim()))
    .join('\n')
    .trim();
}
