import type { BoardEligibility } from '@jobs/lib/types/boardRankingTypes';

/**
 * The eligibility fields of the board filter. `sponsorship: 'any'` and
 * `excludeClearance: false` are explicit off values that win over the
 * applicant vault's defaults; '' and undefined follow the vault.
 */
export interface EligibilityFilterFields {
  eligibleOnly?: boolean | undefined;
  sponsorship?: string | undefined;
  excludeClearance?: boolean | undefined;
}

type Eligibility = BoardEligibility | null | undefined;

/**
 * Whether "Only roles I'm eligible for" is on: an explicit choice wins,
 * otherwise it follows what the server applied from the applicant vault.
 */
export function eligibleOnlyActive(
  filter: EligibilityFilterFields,
  eligibility: Eligibility,
): boolean {
  if (filter.eligibleOnly !== undefined)
    return filter.eligibleOnly && Boolean(eligibility?.available);
  return Boolean(eligibility?.available && eligibility.fromVault && eligibility.applied);
}

/** The vault defaults apply unless "eligible only" was turned off. */
function vaultDefaultsOn(filter: EligibilityFilterFields, eligibility: Eligibility): boolean {
  return Boolean(eligibility?.available) && filter.eligibleOnly !== false;
}

/** The sponsorship filter the board applies: the seeker's choice, else the vault's. */
export function effectiveSponsorship(
  filter: EligibilityFilterFields,
  eligibility: Eligibility,
): string {
  if (filter.sponsorship === 'any') return '';
  if (filter.sponsorship) return filter.sponsorship;
  return vaultDefaultsOn(filter, eligibility) ? (eligibility?.vaultSponsorship ?? '') : '';
}

/** The value to store when the seeker picks sponsorship `value` ('' = Any). */
export function chosenSponsorship<T extends string>(
  value: T,
  filter: EligibilityFilterFields,
  eligibility: Eligibility,
): T | 'any' {
  if (value !== '') return value;
  return vaultDefaultsOn(filter, eligibility) && eligibility?.vaultSponsorship ? 'any' : value;
}

/** Whether roles needing a clearance are hidden: the seeker's choice, else the vault's. */
export function effectiveExcludeClearance(
  filter: EligibilityFilterFields,
  eligibility: Eligibility,
): boolean {
  if (filter.excludeClearance !== undefined) return filter.excludeClearance;
  return vaultDefaultsOn(filter, eligibility) && Boolean(eligibility?.vaultExcludeClearance);
}

/** "Clear all": every filter off, the vault's eligibility defaults included. */
export function clearedEligibility(eligibility: Eligibility): { eligibleOnly?: false } {
  return eligibility?.available ? { eligibleOnly: false } : {};
}
