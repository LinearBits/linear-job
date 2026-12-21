import { preloadableLazy } from '@/shell/preloadableLazy';

/** Auto-apply route pages stay in separate lazy chunks. */
export const ApplyKitLayout = preloadableLazy(() =>
  import('./ApplyKitLayout').then((m) => m.ApplyKitLayout),
);
export const AIApplyPage = preloadableLazy(() =>
  import('./ai-apply/AIApplyPage').then((m) => m.AIApplyPage),
);
export const WritingKitHubPage = preloadableLazy(() =>
  import('./WritingKitHubPage').then((m) => m.WritingKitHubPage),
);
