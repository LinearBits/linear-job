import { STUDIO_NAV_GROUPS, type StudioNavItem } from '@jobs/shell/studio/studioNav';
import { activeNavItem, type JobsNavItem } from './jobsNavItems';

/**
 * The header group whose pages a workspace lists as tabs once the unified rail
 * carries the workspaces themselves. Home, Discover and Hiring have none: the
 * rail lists their pages.
 */
const WORKSPACE_TAB_GROUPS: Partial<Record<JobsNavItem['id'], string>> = {
  pipeline: 'pipeline',
  apply: 'apply',
};

export interface JobsWorkspaceTabs {
  /** The workspace's name, as the rail and the Jobs nav call it. */
  label: string;
  items: readonly StudioNavItem[];
}

/**
 * The open workspace's pages for the header's tools mode: Pipeline keeps
 * Applications, Inbox, Interviews, Work Search and Network one click away (the
 * rail lacks Interviews and Network); Apply Kit keeps AI Apply, Résumés and the
 * Writing Kit with its ▾ pages.
 */
export function jobsWorkspaceTabs(pathname: string): JobsWorkspaceTabs | null {
  const workspace = activeNavItem(pathname);
  const groupId = workspace ? WORKSPACE_TAB_GROUPS[workspace.id] : undefined;
  const group = groupId ? STUDIO_NAV_GROUPS.find((entry) => entry.id === groupId) : undefined;
  return workspace && group ? { label: workspace.label, items: group.items } : null;
}
