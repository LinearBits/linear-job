import { useAuth } from '@/platform/session/authContext';

/**
 * True only for a verified, non-anonymous session. Prefer this over `canWrite`
 * (`!impersonating`) when deciding whether to call signed-in-only APIs — guests
 * can write locally but get 401 from `/api/jobs/*` vault/credits/etc.
 */
export function useSignedIn(): boolean {
  const { configured, loading, userId, isAnonymous } = useAuth();
  return configured && !loading && !!userId && !isAnonymous;
}
