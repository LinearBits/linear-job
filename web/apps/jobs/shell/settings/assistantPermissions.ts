/** Each assistant's connector settings, where a custom MCP server is added. */
export const ASSISTANT_CONNECTORS: ReadonlyArray<{ id: string; label: string; url: string }> = [
  { id: 'claude', label: 'Claude', url: 'https://claude.ai/settings/connectors' },
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/#settings/Connectors' },
];

/** Consent and connection history use the same names for each MCP grant. */
const permissions = [
  {
    scope: 'jobs:read',
    label: 'Read Jobs',
    detail:
      'Search jobs and see matches, applications, notes, follow-ups, preferences, setup, credits and unread mail summaries.',
  },
  {
    scope: 'jobs:write',
    label: 'Act in Jobs',
    detail:
      'Save jobs, approve or decline matches, and pause or resume matching. Approval starts AI Apply and uses one credit. Requires Read Jobs.',
  },
  {
    scope: 'learn:read',
    label: 'Read Learn',
    detail:
      'Browse courses, articles and study plans. See your enrollment progress and active credentials.',
  },
  {
    scope: 'learn:write',
    label: 'Write Learn',
    detail: 'Create study plans and bookmark or unbookmark problems. Requires Read Learn.',
  },
  {
    scope: 'workspace:read',
    label: 'Search workspace titles',
    detail: 'Find your canvases, rooms, interviews, bookings and support tickets by title.',
  },
  {
    scope: 'workspace:write',
    label: 'Write Workspace',
    detail: 'Create study canvases and append notes to canvases. Requires Search workspace titles.',
  },
  {
    scope: 'erp:read',
    label: 'Read ERP',
    detail:
      'See workspace memberships and search records you can access. Requires a verified email.',
  },
];

export function grantedPermission(scope: string) {
  return permissions.find((permission) => permission.scope === scope);
}

export function permissionSummary(scopes: string[]): string {
  return (
    scopes.map((scope) => grantedPermission(scope)?.label ?? scope).join(' · ') ||
    'No permissions reported'
  );
}

export function permissionChoices(scope: string, supported = ['jobs:read', 'jobs:write']) {
  const requested = new Set(scope.trim().split(/\s+/).filter(Boolean));
  if (requested.has('jobs:write')) requested.add('jobs:read');
  if (requested.has('learn:write')) requested.add('learn:read');
  if (requested.has('workspace:write')) requested.add('workspace:read');
  const known = permissions.filter((p) =>
    requested.size ? requested.has(p.scope) : p.scope.endsWith(':read'),
  );
  if (requested.size && known.length !== requested.size) return null;
  // Discovery can advertise more scopes than this account can use.
  const choices = known.filter(
    (p) =>
      supported.includes(p.scope) &&
      (p.scope !== 'jobs:write' || supported.includes('jobs:read')) &&
      (p.scope !== 'learn:write' || supported.includes('learn:read')) &&
      (p.scope !== 'workspace:write' || supported.includes('workspace:read')),
  );
  if (!choices.length) return null;
  const unavailable = requested.size ? known.filter((p) => !choices.includes(p)) : [];
  return { choices, unavailable };
}
