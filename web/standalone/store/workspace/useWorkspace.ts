import { createContext, useContext } from 'react';

export interface WorkspaceAppearanceCtx {
  theme: 'dark' | 'light';
  density: 'compact' | 'ultra' | 'spacious';
  palette: 'default' | 'cb';
}

export interface WorkspaceNavigationCtx {
  enterLearn: (tab?: string | null | unknown, opts?: unknown) => boolean | void;
  openProblem: (id: string, opts?: unknown) => void;
  enterProfile: (hash?: string) => void;
  enterPricing: () => void;
  enterInterviews: () => void;
  navigateToAppUrl: (url: string, opts?: { replace?: boolean }) => boolean | void;
}

export const WorkspaceAppearanceContext = createContext<WorkspaceAppearanceCtx | null>(null);
export const WorkspaceNavigationContext = createContext<WorkspaceNavigationCtx | null>(null);

const FALLBACK_NAV: WorkspaceNavigationCtx = {
  enterLearn: () => {},
  openProblem: () => {},
  enterProfile: () => {},
  enterPricing: () => {},
  enterInterviews: () => {},
  navigateToAppUrl: (url) => {
    if (typeof window !== 'undefined') window.location.assign(url);
  },
};

export function useOptionalWorkspaceAppearance(): WorkspaceAppearanceCtx | null {
  return useContext(WorkspaceAppearanceContext);
}

export function useWorkspaceNavigation(): WorkspaceNavigationCtx {
  return useContext(WorkspaceNavigationContext) ?? FALLBACK_NAV;
}

export function useOptionalWorkspaceNavigation(): WorkspaceNavigationCtx | null {
  return useContext(WorkspaceNavigationContext);
}
