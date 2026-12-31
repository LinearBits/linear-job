import { randomId } from '@linearbits/shared/randomId';

const LOCAL_PREFIX = 'local-';

/** Client-side id for guest-only records before server migration. */
export function createLocalId(): string {
  return randomId(LOCAL_PREFIX);
}

export function isLocalId(id: string): boolean {
  return id.startsWith(LOCAL_PREFIX);
}
