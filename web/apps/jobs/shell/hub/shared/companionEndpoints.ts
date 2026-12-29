import { apiUrl } from '@linearbits/shared/api/request';
import { JOBS_PATHS } from '@jobs/jobsPaths';

export function belongsToWorkspace(appBase: string | null): boolean {
  if (!appBase || typeof window === 'undefined') return true;
  try {
    const normalize = (value: string) => {
      const url = new URL(value);
      if (url.hostname === 'www.linearbits.com') url.hostname = 'linearbits.com';
      if (url.hostname === '127.0.0.1') url.hostname = 'localhost';
      return url.origin;
    };
    return normalize(appBase) === normalize(window.location.href);
  } catch {
    return false;
  }
}

/** The extension appends Jobs-relative paths to appBase, including /pipeline and /resumes. */
export function resolveCompanionEndpoints(): { apiBase: string; appBase: string } {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://linearbits.com';
  const appBase = origin + JOBS_PATHS.home;
  try {
    const resolved = new URL(apiUrl('/api/extension/v1/bootstrap'), appBase);
    // Vite proxies /api. A workspace-pinned extension trusts the web origin,
    // even when the local API is listening on a separate loopback port.
    const loopback = ['localhost', '127.0.0.1', '[::1]'];
    if (
      import.meta.env.DEV &&
      loopback.includes(window.location.hostname) &&
      loopback.includes(resolved.hostname)
    ) {
      return { apiBase: origin, appBase };
    }
    return { apiBase: resolved.origin, appBase };
  } catch {
    return { apiBase: origin, appBase };
  }
}
