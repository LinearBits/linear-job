import { createLocalPagePrefsStore, type PageKitHost } from '@linearbits/sdk/ui';
import { reloadOnceForStaleChunk } from '@/lib/runtime/staleChunkRecovery';
import { reportCrash } from '@/lib/telemetry/crashReporter';

/**
 * The SDK page kit's host for the résumé parser: its view choices kept in this
 * browser, and panel crashes sent to the crash reporter (after the one
 * stale-chunk reload a new deploy may need).
 */
export const resumeParserPageKitHost: PageKitHost = {
  prefs: createLocalPagePrefsStore('linearbits.jobs.resume-parser.page-prefs.v1'),
  onPanelCrash: (error, { what, componentStack }) => {
    if (reloadOnceForStaleChunk(error)) return;
    reportCrash(error, {
      where: 'resume-parser-panel',
      tags: { panel: what },
      extra: { componentStack },
    });
  },
  onPanelRetry: reloadOnceForStaleChunk,
};
