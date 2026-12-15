/** Every query key the search page writes; a rewrite clears them all first. */
export const SEARCH_FILTER_KEYS = [
  'q',
  'role',
  'company',
  'country',
  'remote',
  'source',
  'location',
  'department',
  'workMode',
  'employmentType',
  'contractTypes',
  'contractType',
  'payPeriod',
  'payUnit',
  'seniority',
  'salaryMin',
  'salaryMax',
  'salaryCurrency',
  'sponsorship',
  'eligibleOnly',
  'excludeClearance',
  'payTransparency',
  'benefits',
  'industry',
  'companySize',
  'applicationChannel',
  'postedWithinDays',
  'skills',
  'excludeCompanies',
  'excludeSkills',
  'changedWithinDays',
  'ghostRisk',
  'matchFloor',
  'sort',
  'lat',
  'lng',
  'radiusKm',
  'includeRemote',
  // A new search starts on page 1, so a filter write drops the page.
  'page',
] as const;

/**
 * Saved-search link params. The search route clears them once the saved
 * search has loaded and the seeker edits the board, never while it loads.
 */
export const SAVED_SEARCH_ROUTE_KEYS = ['savedSearch', 'unsubscribe'] as const;
