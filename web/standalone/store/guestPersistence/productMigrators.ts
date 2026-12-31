import type { FeatureKey } from '@/platform/api/billingApi';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';

export interface GuestProductMigrationContext {
  userId: string;
  can: (feature: FeatureKey) => boolean;
}

export interface GuestProductMigrationResult {
  message: string | null;
  retry: boolean;
}

export interface GuestProductMigrator {
  id: string;
  migrate: (context: GuestProductMigrationContext) => Promise<GuestProductMigrationResult>;
}

const MIGRATORS_TOKEN = createRuntimeToken<Map<string, GuestProductMigrator>>(
  'standalone/guestPersistence/migrators',
);

export function registerGuestProductMigrator(
  migrator: GuestProductMigrator,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  const map = runtime.get(MIGRATORS_TOKEN, () => new Map<string, GuestProductMigrator>());
  map.set(migrator.id, migrator);
}

export function registeredGuestProductMigrators(
  runtime: AppRuntime = currentAppRuntime(),
): GuestProductMigrator[] {
  const map = runtime.get(MIGRATORS_TOKEN, () => new Map<string, GuestProductMigrator>());
  return [...map.values()];
}
