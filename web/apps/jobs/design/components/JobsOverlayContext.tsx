import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { JobsHue } from '../jobsHue';

export interface JobsOverlayTheme {
  readonly hue: JobsHue;
  readonly density?: string | undefined;
  readonly uiDensity?: 'compact' | 'comfortable' | undefined;
}

const JobsOverlayContext = createContext<JobsOverlayTheme>({ hue: 'teal' });

/**
 * Propagates the active Jobs workspace hue and density to portalled
 * `JobsDialog` and `JobsSheet` overlays mounted directly under `document.body`.
 */
export function JobsOverlayProvider({
  hue,
  density,
  uiDensity,
  children,
}: JobsOverlayTheme & { readonly children: ReactNode }) {
  const value = useMemo(
    () => ({ hue, density, uiDensity }),
    [hue, density, uiDensity],
  );
  return <JobsOverlayContext.Provider value={value}>{children}</JobsOverlayContext.Provider>;
}

export function useJobsOverlayTheme(): JobsOverlayTheme {
  return useContext(JobsOverlayContext);
}
