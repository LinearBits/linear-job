import { useAuth } from '@/platform/session/authContext';

export interface JobsPrivateSurface {
  /**
   * True while an admin is impersonating the member: their inbox threads,
   * mail, interview requests, and the counts derived from them stay hidden.
   */
  hidden: boolean;
}

/**
 * The one rule for the member's private Jobs surfaces (inbox, mail, interview
 * requests). Impersonation is for support and debugging the account's
 * workspace; it is never a way to read the member's correspondence.
 */
export function useJobsPrivateSurface(): JobsPrivateSurface {
  const { impersonating } = useAuth();
  return { hidden: Boolean(impersonating) };
}
