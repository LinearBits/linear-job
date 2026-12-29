/**
 * Built-in static reference tables for Offer & Comp Studio.
 * All tax and cost-of-living figures are approximate planning estimates only.
 */

export interface VestingSchedule {
  id: 'standard' | 'frontloaded' | 'backloaded' | 'cliff_only';
  label: string;
  shares: readonly [number, number, number, number];
}

export const VESTING_SCHEDULES: readonly VestingSchedule[] = [
  { id: 'standard', label: 'Standard 25 / 25 / 25 / 25', shares: [0.25, 0.25, 0.25, 0.25] },
  { id: 'frontloaded', label: 'Front-loaded 35 / 30 / 20 / 15', shares: [0.35, 0.3, 0.2, 0.15] },
  { id: 'backloaded', label: 'Back-loaded 5 / 15 / 40 / 40', shares: [0.05, 0.15, 0.4, 0.4] },
  { id: 'cliff_only', label: 'Year-1 cliff 0 / 33 / 33 / 34', shares: [0, 0.33, 0.33, 0.34] },
];

export interface CostLocationPreset {
  id: string;
  label: string;
  effectiveTaxRate: number; // Combined income + payroll rough estimate
  colIndex: number; // 1.0 = US national median baseline
  note: string;
}

export const LOCATION_PRESETS: readonly CostLocationPreset[] = [
  {
    id: 'sf',
    label: 'San Francisco / Bay Area',
    effectiveTaxRate: 0.36,
    colIndex: 1.72,
    note: 'Federal + CA state + payroll estimate',
  },
  {
    id: 'nyc',
    label: 'New York City',
    effectiveTaxRate: 0.37,
    colIndex: 1.68,
    note: 'Federal + NY state/city + payroll estimate',
  },
  {
    id: 'seattle',
    label: 'Seattle',
    effectiveTaxRate: 0.27,
    colIndex: 1.38,
    note: 'Federal + payroll (no state income tax) estimate',
  },
  {
    id: 'austin',
    label: 'Austin / Texas',
    effectiveTaxRate: 0.27,
    colIndex: 1.08,
    note: 'Federal + payroll (no state income tax) estimate',
  },
  {
    id: 'chicago',
    label: 'Chicago',
    effectiveTaxRate: 0.31,
    colIndex: 1.16,
    note: 'Federal + IL flat state + payroll estimate',
  },
  {
    id: 'us_low',
    label: 'US Remote (low-tax state)',
    effectiveTaxRate: 0.26,
    colIndex: 0.96,
    note: 'Federal + payroll baseline estimate',
  },
  {
    id: 'london',
    label: 'London',
    effectiveTaxRate: 0.36,
    colIndex: 1.48,
    note: 'UK income tax + NIC estimate',
  },
  {
    id: 'toronto',
    label: 'Toronto',
    effectiveTaxRate: 0.34,
    colIndex: 1.24,
    note: 'Federal + ON tax + CPP/EI estimate',
  },
  {
    id: 'berlin',
    label: 'Berlin',
    effectiveTaxRate: 0.41,
    colIndex: 1.12,
    note: 'German income tax + social contributions estimate',
  },
  {
    id: 'amsterdam',
    label: 'Amsterdam',
    effectiveTaxRate: 0.38,
    colIndex: 1.22,
    note: 'Dutch Box 1 baseline estimate (excl. 30% ruling)',
  },
];

export interface OfferVestYear {
  year: 1 | 2 | 3 | 4;
  cash: number;
  signOn: number;
  vestedEquity: number;
  benefits: number;
  total: number;
}

export function computeVestingTimeline(input: {
  base: number;
  bonus: number;
  equityTotal4Yr: number;
  signOn: number;
  benefits: number;
  scheduleId: VestingSchedule['id'];
  equityGrowthPct: number;
}): OfferVestYear[] {
  const schedule =
    VESTING_SCHEDULES.find((s) => s.id === input.scheduleId) ?? VESTING_SCHEDULES[0]!;
  return ([1, 2, 3, 4] as const).map((year, idx) => {
    const growth = Math.pow(1 + input.equityGrowthPct / 100, idx);
    const vestedEquity = Math.round(input.equityTotal4Yr * schedule.shares[idx]! * growth);
    const signOn = year === 1 ? Math.round(input.signOn) : 0;
    const cash = Math.round(input.base + input.bonus);
    const benefits = Math.round(input.benefits);
    return {
      year,
      cash,
      signOn,
      vestedEquity,
      benefits,
      total: cash + signOn + vestedEquity + benefits,
    };
  });
}

export function estimateTakeHome(
  annualGross: number,
  locationId: string,
): {
  netAnnual: number;
  netMonthly: number;
  taxAmount: number;
  colAdjustedPower: number;
  preset: CostLocationPreset;
} {
  const preset = LOCATION_PRESETS.find((p) => p.id === locationId) ?? LOCATION_PRESETS[3]!;
  const safeGross = Math.max(0, annualGross);
  // Modest progressive adjustment for higher/lower gross bands around $180k.
  const bracketDelta =
    safeGross > 180_000
      ? Math.min(0.08, (safeGross - 180_000) / 4_000_000)
      : safeGross < 90_000
        ? -0.05
        : 0;
  const effRate = Math.min(0.55, Math.max(0.12, preset.effectiveTaxRate + bracketDelta));
  const taxAmount = Math.round(safeGross * effRate);
  const netAnnual = Math.max(0, Math.round(safeGross - taxAmount));
  return {
    netAnnual,
    netMonthly: Math.round(netAnnual / 12),
    taxAmount,
    colAdjustedPower: Math.round(netAnnual / preset.colIndex),
    preset,
  };
}

export function buildCounterOfferScript(input: {
  companyName: string;
  roleTitle?: string | undefined;
  currentBase: number;
  currentAnnualTotal: number;
  targetTotal: number;
  competingName?: string | undefined;
  competingTotal?: number | undefined;
  currencyFormatter: (amount: number) => string;
}): string {
  const company = input.companyName.trim() || 'your team';
  const role = input.roleTitle?.trim() || 'this role';
  const askBase = Math.max(input.currentBase, Math.round(input.currentBase * 1.1));
  const gap =
    input.competingTotal && input.competingTotal > input.currentAnnualTotal
      ? input.competingTotal - input.currentAnnualTotal
      : Math.max(0, input.targetTotal - input.currentAnnualTotal);
  const competingLine =
    input.competingTotal && input.competingTotal > input.currentAnnualTotal
      ? `I am also evaluating another offer${input.competingName ? ` from ${input.competingName}` : ''} valued around ${input.currencyFormatter(input.competingTotal)} per year, which puts a ${input.currencyFormatter(gap)} gap between the two packages.`
      : `Based on my target market range and the scope of ${role}, bridging roughly ${input.currencyFormatter(gap)} in total compensation would make this an easy yes.`;

  return [
    `Subject: Thank you for the ${role} offer — quick compensation question`,
    '',
    `Hi [Recruiter Name],`,
    '',
    `Thank you again for the offer to join ${company} as ${role}. I really enjoyed speaking with the team and I am excited about the impact we discussed.`,
    '',
    competingLine,
    '',
    `If we can adjust base salary closer to ${input.currencyFormatter(askBase)} (or bridge the difference through sign-on bonus or equity grant), I would be ready to sign right away and get started.`,
    '',
    `Would you be open to exploring that with the hiring manager?`,
    '',
    `Best regards,`,
    `[Your Name]`,
  ].join('\n');
}
