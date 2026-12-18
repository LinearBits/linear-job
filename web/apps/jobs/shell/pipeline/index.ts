import { lazy } from 'react';

/** Pipeline pages stay lazy so badge hooks do not load their page chunks. */
export const PipelineLayout = lazy(() =>
  import('./PipelineLayout').then((m) => ({ default: m.PipelineLayout })),
);
export const ApplicationsPage = lazy(() =>
  import('./applications/ApplicationsPage').then((m) => ({ default: m.ApplicationsPage })),
);
export const FollowUpsPage = lazy(() =>
  import('./followUps/FollowUpsPage').then((m) => ({ default: m.FollowUpsPage })),
);
export const InboxPage = lazy(() =>
  import('./inbox/InboxPage').then((m) => ({ default: m.InboxPage })),
);
export const InterviewsHubPage = lazy(() =>
  import('./interviews/InterviewsHubPage').then((m) => ({
    default: m.InterviewsHubPage,
  })),
);
export const NetworkCrmPage = lazy(() =>
  import('./network/NetworkCrmPage').then((m) => ({
    default: m.NetworkCrmPage,
  })),
);
/** Job detail's "Interview booking link" sheet: `{ job, application, onClose }`. */
export const ScheduleInterviewDrawer = lazy(() =>
  import('./interviews/ScheduleInterviewDrawer').then((m) => ({
    default: m.ScheduleInterviewDrawer,
  })),
);
/** Nav badges: active applications on Pipeline, unread on Inbox (0 while impersonating). */
export { useActiveApplicationsCount, useInboxUnread } from './pipelineBadges';
