import { lazy } from 'react';

/** Auto-apply route pages stay in separate lazy chunks. */
export const ApplyKitLayout = lazy(() =>
  import('./ApplyKitLayout').then((m) => ({ default: m.ApplyKitLayout })),
);
export const AIApplyPage = lazy(() =>
  import('./ai-apply/AIApplyPage').then((m) => ({ default: m.AIApplyPage })),
);
export const WritingKitHubPage = lazy(() =>
  import('./WritingKitHubPage').then((m) => ({ default: m.WritingKitHubPage })),
);
