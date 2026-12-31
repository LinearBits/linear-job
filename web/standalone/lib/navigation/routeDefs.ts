import type { FeatureFlagKey } from '@/lib/siteConfig';

export type RouteFlagGate = { keys: readonly FeatureFlagKey[]; feature: string };

export const ROUTE_FLAG_GATES = {
  jobs: { keys: ['jobs'] as readonly FeatureFlagKey[], feature: 'Linear Jobs' },
  interviews: { keys: ['interview'] as readonly FeatureFlagKey[], feature: 'Interviews' },
} as const;

export type GatedRoute = keyof typeof ROUTE_FLAG_GATES;
