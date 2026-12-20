/** What was read off the posting when a role was saved, and how it fits. */
export interface ApplicationCapture {
  /** Where the employer takes applications; the listing's own link is `sourceUrl`. */
  applyUrl?: string;
  /** The employer's own site, never a job board. */
  companyWebsite?: string;
  postedAt?: string;
  /** The main résumé against this role; absent when there is nothing to compare. */
  fit?: { score: number; verdict: string; matchedSkills: string[]; missingSkills: string[] };
}
