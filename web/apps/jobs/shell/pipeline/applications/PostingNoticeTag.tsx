import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { postingNotice } from './applicationText';

/** "Posting closed" or "Unverified posting" for a role that can no longer be applied to. */
export function PostingNoticeTag({
  app,
  className,
  hue,
}: {
  app: Application;
  className: string;
  hue?: string;
}) {
  const notice = postingNotice(app);
  if (!notice) return null;
  return (
    <span className={className} data-hue={hue} title={notice.title}>
      {notice.label}
    </span>
  );
}
