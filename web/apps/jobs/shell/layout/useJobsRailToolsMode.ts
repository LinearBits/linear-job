import { useUnifiedRailVisible } from '@/lib/chrome/unifiedRail';
import { useIsMobile } from '@/lib/utils/useMediaQuery';

/**
 * True when the unified rail beside Jobs already lists the Jobs workspaces, so
 * the header bar keeps only its tools and the open workspace's tabs. Guests
 * (the rail has no Jobs entry for them), phones (the rail is an overlay there)
 * and a bar standing in the page (tests, embeds) keep every page in the bar.
 */
export function useJobsRailToolsMode(placement: 'header' | 'page', signedIn: boolean): boolean {
  const railVisible = useUnifiedRailVisible();
  const phone = useIsMobile();
  return placement === 'header' && signedIn && railVisible && !phone;
}
