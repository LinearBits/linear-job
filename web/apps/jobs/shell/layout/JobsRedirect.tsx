import { Navigate, useLocation } from 'react-router-dom';

/** Replace the current Jobs address with `to`, merging its query and keeping its hash. */
export function JobsRedirect({ to }: { to: string }) {
  const location = useLocation();
  const [beforeHash = '', targetHash = ''] = to.split('#');
  const [pathname = '/', targetSearch = ''] = beforeHash.split('?');
  const merged = new URLSearchParams(targetSearch);
  for (const [key, value] of new URLSearchParams(location.search)) {
    merged.set(key, value);
  }
  const search = merged.toString() ? `?${merged.toString()}` : '';
  const hash = location.hash || (targetHash ? `#${targetHash}` : '');
  return <Navigate to={{ pathname, search, hash }} replace />;
}
