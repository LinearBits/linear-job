import { useEffect } from 'react';
import { GUEST_DATA_MIGRATED_EVENT } from '@jobs/store/guestPersistence/events';

/** Re-run `onRefresh` after guest local data is migrated to the server on sign-in. */
export function useGuestMigrationRefresh(onRefresh: () => void): void {
  useEffect(() => {
    const handler = (): void => onRefresh();
    window.addEventListener(GUEST_DATA_MIGRATED_EVENT, handler);
    return () => window.removeEventListener(GUEST_DATA_MIGRATED_EVENT, handler);
  }, [onRefresh]);
}
