import { randomId } from '@linearbits/shared/randomId';

// Learn's guest stores use the same prefix, so either side reads the other's ids as local.
const LOCAL_PREFIX = 'local-';

/** Id for a guest's record kept on this device until sign-in moves it to the account. */
export function createLocalId(): string {
  return randomId(LOCAL_PREFIX);
}

/** True for an id `createLocalId` made: the record has not reached the server yet. */
export function isLocalId(id: string): boolean {
  return id.startsWith(LOCAL_PREFIX);
}
