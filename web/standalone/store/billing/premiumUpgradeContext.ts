import { createContext, useContext } from 'react';
import type { BillingInterval } from '@linearbits/shared/billing/types';

export type PremiumUpgradeRequest = {
  source: string;
  planId?: string | undefined;
  returnPath?: string | undefined;
  eyebrow?: string | undefined;
  title?: string | undefined;
  lede?: string | undefined;
  featureLabel?: string | undefined;
  initialCycle?: BillingInterval | undefined;
};

export type PremiumUpgradeApi = {
  open: (request: PremiumUpgradeRequest) => void;
  close: () => void;
};

export const PremiumUpgradeContext = createContext<PremiumUpgradeApi | null>(null);

export function useOptionalPremiumUpgrade(): PremiumUpgradeApi | null {
  return useContext(PremiumUpgradeContext);
}
