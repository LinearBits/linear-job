import { useScreenPref } from '@linearbits/sdk/ui';

/** How the profile view is drawn, remembered per screen. */
export function useProfileDisplay() {
  const [highlights, setHighlights] = useScreenPref<boolean>('highlights', true);
  const [emptySections, setEmptySections] = useScreenPref<boolean>('empty-sections', false);
  return { highlights, setHighlights, emptySections, setEmptySections } as const;
}

export type ProfileDisplay = ReturnType<typeof useProfileDisplay>;
