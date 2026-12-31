/**
 * `data-tour` anchors for the Jobs page tour. Keys carry the page prefix so
 * the spread into `TOUR_ANCHORS` cannot collide; values are `jobs.<part>`.
 */
export const JOBS_TOUR_ANCHORS = {
  /** JobsLayout — credits and the gear in Learn's header, or JobsTopBar above the page; absent while access is denied and on pages the tour stays off (`jobsRouteHasTour`). */
  jobsNav: 'jobs.nav',
  /** Every page's bar but Home's: the JobsCommandRow (or a JobsSectionBar that is not folded), the Find jobs search row, Hiring, Résumés. */
  jobsSection: 'jobs.section',
  /** JobsHome — the "to do" menu beside the Today title. */
  jobsNext: 'jobs.next',
  /** JobsHome — the Follow-ups and Pipeline cards. */
  jobsCards: 'jobs.cards',
  /** JobsTopBar — the gear that opens Jobs settings (`/jobs/settings`). */
  jobsPrefs: 'jobs.prefs',
} as const;
