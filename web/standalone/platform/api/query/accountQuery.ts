/**
 * Account-scoped reads and writes on the shared query client.
 *
 * A read is declared once, as an `AccountQuery`: a key (domain, resource,
 * arguments) and a typed fetcher from `platform/api`. The hooks here put the
 * current identity in front of that key, so two accounts can never share a
 * cache entry, and a component re-renders onto the new identity's entry the
 * moment the session changes.
 */
import { skipToken, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { currentAccountSession } from '@/lib/session/accountSession';
import { useAccountIdentity } from '@/platform/session/useAccountSession';
import type { PlatformResult } from '../platformClient';
import { queryClient } from './queryClient';

/** Everything in a key after the identity: domain, resource, then arguments. */
export type AccountKeyParts = readonly [domain: string, resource: string, ...args: unknown[]];
type AccountQueryKey = readonly [identity: string, ...AccountKeyParts];

export interface AccountQuery<T> {
  readonly key: AccountKeyParts;
  readonly read: (signal: AbortSignal) => Promise<T>;
  /** Overrides the client default (30s). `Infinity` for data only a write changes. */
  readonly staleTime?: number;
}

export function accountQuery<T>(
  key: AccountKeyParts,
  read: (signal: AbortSignal) => Promise<T>,
  options: { staleTime?: number } = {},
): AccountQuery<T> {
  return { key, read, ...options };
}

function accountQueryKey(identity: string, parts: AccountKeyParts): AccountQueryKey {
  return [identity, ...parts];
}

/** A failed platform read, thrown so the query lands in its error state. */
export class PlatformQueryError extends Error {
  readonly status: number;
  readonly reason: string | undefined;

  constructor(result: Extract<PlatformResult<unknown>, { ok: false }>) {
    super(result.error);
    this.name = 'PlatformQueryError';
    this.status = result.status;
    this.reason = result.reason;
  }
}

/** Unwraps a platform read for a query: its data, or a thrown `PlatformQueryError`. */
export async function platformData<T>(request: Promise<PlatformResult<T>>): Promise<T | null> {
  const result = await request;
  if (!result.ok) throw new PlatformQueryError(result);
  return result.data;
}

export interface AccountQueryOptions {
  enabled?: boolean;
  refetchInterval?: number | false;
}

/**
 * Reads `query` for the current identity. `null` (or `enabled: false`) reads
 * nothing and reports `pending`.
 */
export function useAccountQuery<T>(
  query: AccountQuery<T> | null,
  options: AccountQueryOptions = {},
): UseQueryResult<T, Error> {
  const identity = useAccountIdentity();
  const read = query && options.enabled !== false ? query.read : null;
  return useQuery<T, Error, T, AccountQueryKey>(
    {
      queryKey: accountQueryKey(identity, query?.key ?? ['none', 'none']),
      queryFn: read ? ({ signal }) => read(signal) : skipToken,
      ...(query?.staleTime !== undefined ? { staleTime: query.staleTime } : {}),
      ...(options.refetchInterval !== undefined
        ? { refetchInterval: options.refetchInterval }
        : {}),
    },
    queryClient,
  );
}

/** Reads `query` outside React; resolves from cache while it is fresh. */
export function fetchAccountQuery<T>(query: AccountQuery<T>): Promise<T> {
  return queryClient.fetchQuery<T, Error, T, AccountQueryKey>({
    queryKey: accountQueryKey(currentAccountSession().identity, query.key),
    queryFn: ({ signal }) => query.read(signal),
    ...(query.staleTime !== undefined ? { staleTime: query.staleTime } : {}),
  });
}

export function readAccountQueryData<T>(query: AccountQuery<T>): T | undefined {
  return queryClient.getQueryData<T>(accountQueryKey(currentAccountSession().identity, query.key));
}

/**
 * Writes `data` as `query`'s value, but only while `identity` is still the
 * session's: a write that lands after a sign-out must not seed the next account.
 */
export function setAccountQueryData<T>(
  identity: string,
  query: AccountQuery<T>,
  data: T | ((current: T | undefined) => T),
): void {
  if (identity !== currentAccountSession().identity) return;
  queryClient.setQueryData<T>(accountQueryKey(identity, query.key), data);
}

/** Stops in-flight reads of `query` so a write's result is not painted over. */
export function cancelAccountQuery(identity: string, query: AccountQuery<unknown>): Promise<void> {
  return queryClient.cancelQueries({ queryKey: accountQueryKey(identity, query.key) });
}

/**
 * Marks every current-identity read whose key starts with `parts` stale and
 * refetches the mounted ones. `['learning']` refreshes a whole domain.
 */
export function invalidateAccountQueries(parts: readonly unknown[] = []): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: [currentAccountSession().identity, ...parts],
  });
}

/**
 * Runs one async task at a time per `[identity, ...parts]` via the shared
 * QueryClient, coalescing concurrent callers without module-level maps that
 * can outlive a sign-out.
 */
export function coalesceAccountTask(
  identity: string,
  parts: AccountKeyParts,
  run: () => Promise<void>,
  onJoinedDone?: () => void,
): void {
  const queryKey = accountQueryKey(identity, parts);
  const existing = queryClient.getQueryCache().find({ queryKey });
  if (existing?.promise) {
    if (onJoinedDone) void existing.promise.then(onJoinedDone, onJoinedDone);
    return;
  }
  void queryClient
    .fetchQuery({
      queryKey,
      queryFn: async () => {
        await run();
        return true;
      },
      staleTime: 0,
      gcTime: 0,
    })
    .catch(() => {});
}
