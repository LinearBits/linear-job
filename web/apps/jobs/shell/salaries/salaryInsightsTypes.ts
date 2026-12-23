import type { RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';

export type SalaryConfidence = 'high' | 'medium' | 'low' | 'insufficient';

export interface SalaryComparisonRow {
  key: string;
  label: string;
  sampleSize: number;
  companyCount?: number;
  excludedCount?: number;
  p10?: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90?: number | null;
  confidence: SalaryConfidence;
  changePercent90d?: number | null;
  openJobs?: number;
  newJobs30d?: number;
  /** The server's role category for the title, when it sends one. */
  roleCategory?: RoleCategory;
}

export interface SalaryDistributionBin {
  key?: string;
  min?: number;
  max?: number;
  lower?: number;
  upper?: number;
  count: number;
  label?: string;
  percentage?: number;
}

export interface SalaryHistoryPoint {
  date: string;
  sampleSize: number;
  companyCount?: number;
  p25: number | null;
  median: number | null;
  p75: number | null;
  confidence?: SalaryConfidence;
}

interface SalaryInsightsMethodology {
  basis: string;
  statistic: string;
  source: string;
  includesEstimates: boolean;
  minimumSampleSize: number;
  minimumCompanyCount: number;
  minimumOutlierCohort?: number;
  titleGrouping: string;
  outlierPolicy?: string;
  dimensionDerivation?: string;
  oneSidedRanges: string;
  history: string;
  note: string;
}

export interface SalaryInsightsResponse {
  generatedAt: string;
  country: string;
  currency: string;
  windowDays: number;
  total: number;
  disclosed: number;
  excludedCount?: number;
  /** Complete ranges behind the percentiles (one-sided ranges and outliers left out). */
  sampleSize?: number;
  companyCount?: number;
  /** Currencies with disclosed pay in this market, busiest first. */
  currencies?: { code: string; count: number }[];
  coverage: number;
  p10: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90: number | null;
  changePercent90d?: number | null;
  titles: SalaryComparisonRow[];
  distribution: SalaryDistributionBin[];
  history: SalaryHistoryPoint[];
  workModes: SalaryComparisonRow[];
  seniority: SalaryComparisonRow[];
  methodology?: SalaryInsightsMethodology;
  preview?: boolean;
  /** The title search these titles answer ('' or absent: the top titles). */
  titleQuery?: string;
  /** Every title matching `titleQuery`; `titles` holds the best-supported of them. */
  titleMatches?: number;
  /** Older figures served while newer ones are computed; `generatedAt` says when. */
  stale?: boolean;
}

export interface SalaryInsightsQuery {
  country: string;
  currency?: string;
  windowDays: number;
  /** Server-side role filter; families come from each posting's `roleCategory`. */
  role?: RoleCategory | null;
  /** Searches every title in the market, not just the ones on screen. */
  titleQuery?: string;
  /** Called when the market's figures are still being prepared and the read will retry. */
  onPreparing?: () => void;
  signal?: AbortSignal;
}
