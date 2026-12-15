import { useOptionalWorkspaceAppearance } from '@/store/workspace/useWorkspace';

/**
 * Learn's type-scale density for Jobs surfaces: the `--fs-*` scale only exists
 * under a `[data-density]` host, so the module root (and anything Jobs portals
 * out of it) carries the reader's setting. Lives apart from JobsLayout so a
 * popover can read it without importing the whole shell (and its nav graph).
 */
export function useJobsDensity(): string {
  return useOptionalWorkspaceAppearance()?.density ?? 'compact';
}
