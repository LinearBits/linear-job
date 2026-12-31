/**
 * A read whose answer seeds local state (a form draft, an open board): one read
 * per mount, never repeated under the edits made on top of it. `refetch()` still
 * reads again.
 */
export const LIVE_QUERY = { staleTime: 'static', gcTime: 0, retry: false } as const;
