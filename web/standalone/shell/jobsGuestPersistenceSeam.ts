/**
 * Pure store and guest-persistence host seam for Linear Jobs
 * (`../linear-job/web/apps/jobs/store/` and `guestPersistence/`).
 * Contains only non-UI storage, sync-store, and identity-hint primitives.
 */
export { readSignedInOwner } from '../store/auth/signedInHint';
export { createSyncStore } from '../store/createSyncStore';
export { isLocalId } from '../store/guestPersistence/localId';
export {
  registerGuestProductMigrator,
  type GuestProductMigrator,
} from '../store/guestPersistence/productMigrators';
export {
  readStorageJson,
  removeStorageValue,
  writeStorageJson,
  type StorageKey,
} from '../store/persistence/storage';
