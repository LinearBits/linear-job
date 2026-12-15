import type { MigrationResult } from './types';

export const GUEST_DATA_MIGRATED_EVENT = 'linear-pad:jobs:guest-data-migrated';

export function dispatchGuestDataMigrated(result: MigrationResult): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<MigrationResult>(GUEST_DATA_MIGRATED_EVENT, { detail: result }),
  );
}
