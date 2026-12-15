import { Navigate, useLocation } from 'react-router-dom';

/** Replace the current Jobs address with `to`, keeping its query and hash. */
export function JobsRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: to, search, hash }} replace />;
}
