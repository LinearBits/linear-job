import { preloadableLazy } from '@/shell/preloadableLazy';

/** Pipeline pages stay lazy so badge hooks do not load their page chunks. */
export const PipelineLayout = preloadableLazy(() =>
  import('./PipelineLayout').then((m) => m.PipelineLayout),
);
export const ApplicationsPage = preloadableLazy(() =>
  import('./applications/ApplicationsPage').then((m) => m.ApplicationsPage),
);
export const FollowUpsPage = preloadableLazy(() =>
  import('./followUps/FollowUpsPage').then((m) => m.FollowUpsPage),
);
export const InboxPage = preloadableLazy(() =>
  import('./inbox/InboxPage').then((m) => m.InboxPage),
);
export const InterviewsHubPage = preloadableLazy(() =>
  import('./interviews/InterviewsHubPage').then((m) => m.InterviewsHubPage),
);
export const NetworkCrmPage = preloadableLazy(() =>
  import('./network/NetworkCrmPage').then((m) => m.NetworkCrmPage),
);
/** Job detail's "Interview booking link" sheet: `{ job, application, onClose }`. */
export const ScheduleInterviewDrawer = preloadableLazy(() =>
  import('./interviews/ScheduleInterviewDrawer').then((m) => m.ScheduleInterviewDrawer),
);
/** Nav badges: active applications on Pipeline, unread on Inbox (0 while impersonating). */
export { useActiveApplicationsCount, useInboxUnread } from './pipelineBadges';
