import { useCallback, useMemo } from 'react';
import { useFeatureFlagReader } from '@/platform/config/useSiteConfigFeatures';
import { useAuthOptional } from '@/platform/session/authContext';
import { useActiveApplicationsCount, useInboxUnread } from '@jobs/shell/pipeline';
import {
  JOBS_WORKSPACES,
  visibleWorkspaces,
  type JobsNavPage,
  type JobsWorkspace,
} from './jobsNav';

/** Whether a nav entry shows: always, unless its module flag is off. */
export function useNavVisible(): (entry: Pick<JobsNavPage, 'flag'>) => boolean {
  const readFlag = useFeatureFlagReader();
  return useCallback((entry) => !entry.flag || readFlag(entry.flag), [readFlag]);
}

/** The workspaces whose modules are on, each with only its live pages. */
export function useJobsWorkspaces(): JobsWorkspace[] {
  const visible = useNavVisible();
  return useMemo(() => visibleWorkspaces(JOBS_WORKSPACES, visible), [visible]);
}

/** A verified, non-anonymous member (guests still browse every public page). */
export function useJobsSignedIn(): boolean {
  const auth = useAuthOptional();
  return Boolean(auth?.configured && !auth.loading && auth.userId && !auth.isAnonymous);
}

export interface NavBadge {
  count: number;
  label: string;
  /** Wants attention (unread mail) rather than counting (active applications). */
  hot: boolean;
}

/** The count a page wears: unread inbox threads, active applications. */
export function useNavBadges(): (page: JobsNavPage) => NavBadge | null {
  const unread = useInboxUnread();
  const active = useActiveApplicationsCount() ?? 0;
  return useCallback(
    (page) => {
      if (page.badge === 'inboxUnread' && unread > 0) {
        return { count: unread, label: `${unread} unread in your inbox`, hot: true };
      }
      if (page.badge === 'activeApplications' && active > 0) {
        const plural = active === 1 ? '' : 's';
        return { count: active, label: `${active} active application${plural}`, hot: false };
      }
      return null;
    },
    [unread, active],
  );
}

/** A workspace's badge: the sum of its pages' attention counts, so a closed workspace still signals. */
export function workspaceBadge(
  workspace: JobsWorkspace,
  badgeFor: (page: JobsNavPage) => NavBadge | null,
): NavBadge | null {
  const count = workspace.pages.reduce((sum, page) => {
    const badge = badgeFor(page);
    return badge?.hot ? sum + badge.count : sum;
  }, 0);
  return count > 0 ? { count, label: `${count} new in ${workspace.label}`, hot: true } : null;
}
