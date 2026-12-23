/**
 * Query options for a read of live account data made by one open screen:
 * nothing outlives the screen, a session refresh never replaces what the person
 * is editing or repeats the work, and a lost connection reports a failure
 * instead of pausing the read. A key that did not change is read again only by
 * `refetch`, so a dialog that stays mounted while closed needs other options.
 */
export const LIVE_READ = {
  staleTime: 'static',
  gcTime: 0,
  retry: false,
  networkMode: 'always',
} as const;
