/** "Scored N of M": active roles with a stored fit score for the résumé, of all it can see. */
export interface MatchCoverage {
  resumeId: string;
  scored: number;
  total: number;
}

/** The "Only roles I'm eligible for" filter a board page applied. */
export interface BoardEligibility {
  /** The applicant vault states a sponsorship need, no clearance or where the candidate may work, so the filter can apply. */
  available: boolean;
  /** This page hides roles the candidate is not eligible for. */
  applied: boolean;
  /** The filter came from the vault rather than an explicit choice. */
  fromVault: boolean;
  sponsorship?: string;
  excludeClearance: boolean;
  /** Citizens-only roles (incl. ITAR U.S.-person) of countries the candidate is not a citizen or resident of are hidden. */
  excludeCitizenship?: boolean;
  /** What the vault implies whatever this request chose, for showing defaults in the controls. */
  vaultSponsorship?: string;
  vaultExcludeClearance?: boolean;
}

/** Scorer behind a fit score, as the server labels it. */
export type MatchScorerVersion = 'lexicon-v1' | 'hybrid-v1' | 'lexicon-semantic-v1';
