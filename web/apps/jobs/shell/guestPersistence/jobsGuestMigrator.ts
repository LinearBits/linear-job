import {
  registerGuestProductMigrator,
  type GuestProductMigrator,
} from '@/shell/jobsGuestPersistenceSeam';
import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';

/**
 * Jobs' guest stores (`linear-pad:jobs:*`) as one product migrator. Learn's
 * app-wide sign-in hook runs it for the account that signed in from the guest
 * session — on any page, OAuth included — once Jobs has registered it. The
 * migration code itself loads only when a migration actually runs.
 */
const jobsGuestMigrator: GuestProductMigrator = {
  id: 'jobs',
  async migrate({ can, userId }) {
    const [{ buildMigrationMessage, migrateGuestData }, { dispatchGuestDataMigrated }] =
      await Promise.all([
        import('./migrateGuestData'),
        import('@jobs/store/guestPersistence/events'),
      ]);
    const result = await migrateGuestData({ canResumes: can('resumes'), userId });
    dispatchGuestDataMigrated(result);
    return {
      message: buildMigrationMessage(result),
      retry:
        result.failedResumes > 0 ||
        result.failedApplications > 0 ||
        result.failedCoverLetters > 0 ||
        result.failedAnswers > 0 ||
        result.failedNotes > 0,
    };
  },
};

/** Call when the Jobs module mounts. Idempotent per runtime. */
export function registerJobsGuestMigrator(runtime: AppRuntime): void {
  registerGuestProductMigrator(jobsGuestMigrator, runtime);
}
