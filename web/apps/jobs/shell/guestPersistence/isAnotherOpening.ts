import type { TrackedJob } from '@jobs/shell/pipeline/applications/manualApplicationsApi';
import { isActiveStatus } from '@jobs/shell/hub/applications/pipelineMeta';
import type { LocalApplication } from '@jobs/store/guestPersistence/types';

/**
 * A typed-in role matched only by its details can still be another opening:
 * one the account already closed, or a second one typed on this device.
 */
export function isAnotherOpening(
  guest: LocalApplication,
  tracked: TrackedJob,
  joined: ReadonlySet<string>,
): boolean {
  const { id, status } = tracked.application;
  if (!tracked.canAddSeparately) return false;
  return joined.has(id) || (!isActiveStatus(status) && status !== guest.status);
}
