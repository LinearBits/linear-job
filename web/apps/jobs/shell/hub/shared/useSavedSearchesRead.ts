import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import {
  claimLocalSavedSearches,
  loadLocalSavedSearches,
} from '@jobs/store/guestPersistence/savedSearchesLocal';
import { loadAndMigrateSavedSearches, localToSavedSearch } from './savedSearchesHelpers';

/** The account's saved searches, after moving the ones kept on this device into it. */
export function useSavedSearchesRead(signedIn: boolean, userId: string | null) {
  const { queryClient } = useAppRuntime();
  return useQuery(
    {
      queryKey: ['jobs', 'saved-searches', userId],
      enabled: signedIn,
      queryFn: async ({ signal }) => {
        const device = loadLocalSavedSearches(userId);
        // Stamped before the first await, so another account's pass leaves them alone.
        if (userId) claimLocalSavedSearches(userId, new Set(device.map((s) => s.id)));
        const local = device.map(localToSavedSearch);
        try {
          return {
            local,
            outcome: await loadAndMigrateSavedSearches(local, () => signal.aborted),
            failed: false,
          };
        } catch {
          return { local, outcome: null, failed: true };
        }
      },
      ...LIVE_READ,
    },
    queryClient,
  );
}
