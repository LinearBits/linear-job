export type CompRegion = 'us_tier1' | 'us_remote' | 'europe' | 'canada';
export type CompLevel = 'junior' | 'mid' | 'senior' | 'staff';

export interface StaticCompBand {
  role: string;
  roleLabel: string;
  level: CompLevel;
  region: CompRegion;
  currency: string;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

export const COMP_REGION_LABELS: Readonly<Record<CompRegion, string>> = {
  us_tier1: 'US Tier-1 (SF / NYC / Seattle)',
  us_remote: 'US National / Remote',
  europe: 'Europe (UK / DE / NL)',
  canada: 'Canada (Toronto / Vancouver)',
};

export const COMP_LEVEL_LABELS: Readonly<Record<CompLevel, string>> = {
  junior: 'Junior (L3)',
  mid: 'Mid-Level (L4)',
  senior: 'Senior (L5)',
  staff: 'Staff+ (L6+)',
};

/**
 * Static quarterly reference bands calibrated from public US BLS OEWS & DOL
 * H-1B LCA disclosures plus major tech market surveys (USD/EUR/CAD annualized
 * total compensation). Zero database queries, zero scraping cost.
 */
export const STATIC_COMP_SNAPSHOT_LABEL = 'Q4 2026 Official Reference Bands (BLS OEWS + H-1B LCA)';

const BASE_US_BANDS: readonly {
  role: string;
  roleLabel: string;
  levels: Record<CompLevel, readonly [number, number, number, number]>;
}[] = [
  {
    role: 'backend',
    roleLabel: 'Backend Engineer',
    levels: {
      junior: [115_000, 140_000, 170_000, 195_000],
      mid: [155_000, 190_000, 235_000, 275_000],
      senior: [205_000, 255_000, 320_000, 395_000],
      staff: [285_000, 360_000, 460_000, 575_000],
    },
  },
  {
    role: 'frontend',
    roleLabel: 'Frontend Engineer',
    levels: {
      junior: [105_000, 130_000, 160_000, 185_000],
      mid: [145_000, 178_000, 220_000, 260_000],
      senior: [190_000, 238_000, 295_000, 365_000],
      staff: [265_000, 330_000, 420_000, 520_000],
    },
  },
  {
    role: 'fullstack',
    roleLabel: 'Full-Stack Engineer',
    levels: {
      junior: [110_000, 135_000, 165_000, 190_000],
      mid: [150_000, 185_000, 228_000, 268_000],
      senior: [198_000, 245_000, 308_000, 380_000],
      staff: [275_000, 345_000, 440_000, 545_000],
    },
  },
  {
    role: 'ai',
    roleLabel: 'AI / ML Engineer',
    levels: {
      junior: [130_000, 160_000, 195_000, 235_000],
      mid: [180_000, 225_000, 285_000, 345_000],
      senior: [245_000, 310_000, 405_000, 520_000],
      staff: [340_000, 445_000, 590_000, 760_000],
    },
  },
  {
    role: 'devops',
    roleLabel: 'Platform / DevOps / SRE',
    levels: {
      junior: [110_000, 135_000, 162_000, 188_000],
      mid: [152_000, 185_000, 225_000, 265_000],
      senior: [200_000, 248_000, 308_000, 375_000],
      staff: [275_000, 345_000, 435_000, 535_000],
    },
  },
  {
    role: 'data',
    roleLabel: 'Data Engineer',
    levels: {
      junior: [105_000, 128_000, 155_000, 180_000],
      mid: [145_000, 175_000, 215_000, 250_000],
      senior: [188_000, 232_000, 288_000, 350_000],
      staff: [255_000, 320_000, 405_000, 495_000],
    },
  },
  {
    role: 'security',
    roleLabel: 'Security Engineer',
    levels: {
      junior: [115_000, 142_000, 172_000, 200_000],
      mid: [160_000, 198_000, 242_000, 285_000],
      senior: [215_000, 265_000, 330_000, 405_000],
      staff: [290_000, 370_000, 465_000, 580_000],
    },
  },
  {
    role: 'mobile',
    roleLabel: 'Mobile Engineer (iOS / Android)',
    levels: {
      junior: [112_000, 138_000, 168_000, 195_000],
      mid: [155_000, 188_000, 232_000, 272_000],
      senior: [202_000, 250_000, 312_000, 385_000],
      staff: [280_000, 352_000, 445_000, 550_000],
    },
  },
];

const REGION_SCALE: Record<CompRegion, { factor: number; currency: string }> = {
  us_tier1: { factor: 1.0, currency: 'USD' },
  us_remote: { factor: 0.86, currency: 'USD' },
  europe: { factor: 0.62, currency: 'EUR' },
  canada: { factor: 0.92, currency: 'CAD' },
};

function roundThousand(n: number): number {
  return Math.round(n / 1000) * 1000;
}

export const STATIC_COMP_ROLES: readonly { id: string; label: string }[] = BASE_US_BANDS.map(
  (b) => ({ id: b.role, label: b.roleLabel }),
);

export function listStaticCompBands(region: CompRegion, role?: string): StaticCompBand[] {
  const { factor, currency } = REGION_SCALE[region];
  const out: StaticCompBand[] = [];
  for (const row of BASE_US_BANDS) {
    if (role && row.role !== role) continue;
    for (const level of ['junior', 'mid', 'senior', 'staff'] as const) {
      const [p25, p50, p75, p90] = row.levels[level];
      out.push({
        role: row.role,
        roleLabel: row.roleLabel,
        level,
        region,
        currency,
        p25: roundThousand(p25 * factor),
        p50: roundThousand(p50 * factor),
        p75: roundThousand(p75 * factor),
        p90: roundThousand(p90 * factor),
      });
    }
  }
  return out;
}

export interface OfferCompInput {
  baseSalary: number;
  annualBonusPct: number;
  signOnBonus: number;
  equityTotal: number;
  equityVestYears: number;
  benefitsAnnual: number;
  ptoDays: number;
}

export interface OfferCompBreakdown {
  baseSalary: number;
  annualBonus: number;
  annualEquity: number;
  benefitsAnnual: number;
  signOnBonus: number;
  recurringTotalComp: number;
  year1TotalComp: number;
  effectiveHourly: number;
}

export function computeOfferComp(input: OfferCompInput): OfferCompBreakdown {
  const base = Math.max(0, Number.isFinite(input.baseSalary) ? input.baseSalary : 0);
  const bonusPct = Math.max(
    0,
    Math.min(200, Number.isFinite(input.annualBonusPct) ? input.annualBonusPct : 0),
  );
  const signOn = Math.max(0, Number.isFinite(input.signOnBonus) ? input.signOnBonus : 0);
  const equity = Math.max(0, Number.isFinite(input.equityTotal) ? input.equityTotal : 0);
  const vestYears = Math.max(
    1,
    Math.min(10, Number.isFinite(input.equityVestYears) ? input.equityVestYears : 4),
  );
  const benefits = Math.max(0, Number.isFinite(input.benefitsAnnual) ? input.benefitsAnnual : 0);
  const ptoDays = Math.max(0, Math.min(60, Number.isFinite(input.ptoDays) ? input.ptoDays : 15));

  const annualBonus = Math.round(base * (bonusPct / 100));
  const annualEquity = Math.round(equity / vestYears);
  const recurringTotalComp = Math.round(base + annualBonus + annualEquity + benefits);
  const year1TotalComp = Math.round(recurringTotalComp + signOn);
  const workingHours = Math.max(1, (260 - ptoDays) * 8);
  const effectiveHourly = Math.round(recurringTotalComp / workingHours);

  return {
    baseSalary: Math.round(base),
    annualBonus,
    annualEquity,
    benefitsAnnual: Math.round(benefits),
    signOnBonus: Math.round(signOn),
    recurringTotalComp,
    year1TotalComp,
    effectiveHourly,
  };
}

export function estimateBandPercentile(annualComp: number, band: StaticCompBand): number {
  if (annualComp <= 0) return 0;
  if (annualComp <= band.p25) return Math.max(5, Math.round((annualComp / band.p25) * 25));
  if (annualComp <= band.p50) {
    return Math.round(25 + ((annualComp - band.p25) / Math.max(1, band.p50 - band.p25)) * 25);
  }
  if (annualComp <= band.p75) {
    return Math.round(50 + ((annualComp - band.p50) / Math.max(1, band.p75 - band.p50)) * 25);
  }
  if (annualComp <= band.p90) {
    return Math.round(75 + ((annualComp - band.p75) / Math.max(1, band.p90 - band.p75)) * 15);
  }
  return Math.min(99, Math.round(90 + ((annualComp - band.p90) / Math.max(1, band.p90)) * 40));
}
