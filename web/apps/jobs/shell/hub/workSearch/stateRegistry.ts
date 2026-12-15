import type { FormId } from './forms/formIds';
import { hasFormTemplate } from './forms/templateAssets';

export type { FormId };

/**
 * Per-state unemployment work-search metadata driving the Work Search Record
 * export. Seeded from a July 2026 survey of official state agency sites
 * (research/state-work-search-research.json keeps the full notes + sources).
 *
 * `minActivitiesPerWeek` is a conservative floor used only to flag possibly
 * deficient weeks in the preview — it never blocks an export, because states
 * change their rules and claimants may have off-platform activities to add by
 * hand. `officialForm` names a bundled fillable-form adapter (see forms/);
 * states with `officialFormName`/`officialFormUrl` but no adapter get the
 * generic log plus a reference link to the state's own form.
 */

export type WeekEndingDay = 0 | 6; // Date#getDay(): Sunday = 0 (NY-style), Saturday = 6

export type StateCode =
  | 'AL'
  | 'AK'
  | 'AZ'
  | 'AR'
  | 'CA'
  | 'CO'
  | 'CT'
  | 'DE'
  | 'DC'
  | 'FL'
  | 'GA'
  | 'HI'
  | 'ID'
  | 'IL'
  | 'IN'
  | 'IA'
  | 'KS'
  | 'KY'
  | 'LA'
  | 'ME'
  | 'MD'
  | 'MA'
  | 'MI'
  | 'MN'
  | 'MS'
  | 'MO'
  | 'MT'
  | 'NE'
  | 'NV'
  | 'NH'
  | 'NJ'
  | 'NM'
  | 'NY'
  | 'NC'
  | 'ND'
  | 'OH'
  | 'OK'
  | 'OR'
  | 'PA'
  | 'RI'
  | 'SC'
  | 'SD'
  | 'TN'
  | 'TX'
  | 'UT'
  | 'VT'
  | 'VA'
  | 'WA'
  | 'WV'
  | 'WI'
  | 'WY';

export interface StateWorkSearchSpec {
  code: StateCode;
  name: string;
  /** Benefit-week end day. Saturday everywhere surveyed except New York (Sunday). */
  weekEndingDay: WeekEndingDay;
  /** Conservative numeric floor for the deficiency flag; 1 when no fixed number is published. */
  minActivitiesPerWeek: number;
  /** Human wording of the requirement when it is more nuanced than the number. */
  minActivitiesLabel?: string;
  /** Bundled form adapter id, when the state's official form ships with the app. */
  officialForm: FormId | null;
  /** The state's own form, linked for reference even when no adapter is bundled. */
  officialFormName?: string;
  officialFormUrl?: string;
}

export const WORK_SEARCH_STATES: Readonly<Record<StateCode, StateWorkSearchSpec>> = {
  AL: {
    code: 'AL',
    name: 'Alabama',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    officialForm: null,
  },
  AK: {
    code: 'AK',
    name: 'Alaska',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    minActivitiesLabel: '2 (1 if more than 55 road miles from a job center)',
    officialForm: 'AK_WORK_SEARCH_LOG',
    officialFormName: 'Work Search Log',
    officialFormUrl: 'https://labor.alaska.gov/unemployment/documents/work_search_log.pdf',
  },
  AZ: {
    code: 'AZ',
    name: 'Arizona',
    weekEndingDay: 6,
    minActivitiesPerWeek: 4,
    minActivitiesLabel: '4 contacts, on at least 4 different days',
    officialForm: 'AZ_UB101A',
    officialFormName: 'UB-101-A — Work Search Log',
    officialFormUrl: 'https://des.az.gov/sites/default/files/legacy/dl/UB-101-A.pdf',
  },
  AR: {
    code: 'AR',
    name: 'Arkansas',
    weekEndingDay: 6,
    minActivitiesPerWeek: 5,
    officialForm: null,
    officialFormName: 'ESD-ARK-502 RB — weekly claim form with job-contacts table',
    officialFormUrl: 'https://dws.arkansas.gov/wp-content/uploads/ESD-ARK-502RB-wWork-Search-1.pdf',
  },
  CA: {
    code: 'CA',
    name: 'California',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'no fixed statewide number; look for work each week and keep a record',
    officialForm: null,
  },
  CO: {
    code: 'CO',
    name: 'Colorado',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'varies; CDLE recommends at least 5 per week, reported in MyUI+',
    officialForm: null,
    officialFormName: 'Track Your Work-Search Activities (log template)',
  },
  CT: {
    code: 'CT',
    name: 'Connecticut',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    minActivitiesLabel: '3 work-search activities, including at least 1 employer contact',
    officialForm: 'CT_UI230',
    officialFormName: 'UI-230 — Unemployment Insurance Work Search Record',
    officialFormUrl: 'https://portal.ct.gov/dol/-/media/dolui/work-search-record-ui-230.pdf',
  },
  DE: {
    code: 'DE',
    name: 'Delaware',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'at least 1 new work-search contact (unique employer/position) per week',
    officialForm: null,
    officialFormName: 'Work Search Log (back of the UI Claimant Handbook)',
    officialFormUrl:
      'https://laborfiles.delaware.gov/main/dui/handbook/UI%20Claimant%20Handbook.pdf',
  },
  DC: {
    code: 'DC',
    name: 'District of Columbia',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    officialForm: null,
    officialFormName: 'Work Search Log',
    officialFormUrl:
      'https://does.dc.gov/sites/default/files/dc/sites/does/page_content/attachments/4_WorkSearchLog_0.pdf',
  },
  FL: {
    code: 'FL',
    name: 'Florida',
    weekEndingDay: 6,
    minActivitiesPerWeek: 5,
    minActivitiesLabel: '5 employer contacts per week (3 in counties under 75,000 population)',
    officialForm: null,
    officialFormName: 'Work Search Record (FloridaCommerce)',
  },
  GA: {
    code: 'GA',
    name: 'Georgia',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    minActivitiesLabel: '3 new job contacts per week (employers not previously contacted)',
    officialForm: 'GA_DOL2798',
    officialFormName: 'DOL-2798 — Weekly Work Search Activities Record',
    officialFormUrl:
      'https://dol.georgia.gov/document/unemployment-benefits/ui-weekly-work-search-record-dol-2798/download',
  },
  HI: {
    code: 'HI',
    name: 'Hawaii',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    officialForm: null,
    officialFormName: 'UC-253 — Record of Work Search Activities',
    officialFormUrl:
      'https://labor.hawaii.gov/ui/files/2024/07/UC-253-Record-of-Work-Search-Activities.pdf.pdf',
  },
  ID: {
    code: 'ID',
    name: 'Idaho',
    weekEndingDay: 6,
    minActivitiesPerWeek: 5,
    officialForm: null,
    officialFormName: 'Work Search Log',
    officialFormUrl: 'https://www.labor.idaho.gov/wp-content/uploads/2026/07/Work-search-log.pdf',
  },
  IL: {
    code: 'IL',
    name: 'Illinois',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel:
      'no fixed statewide number; actively look for work each week and keep this record',
    officialForm: 'IL_ADJ034F',
    officialFormName: 'ADJ034F — Work Search Record',
    officialFormUrl:
      'https://ides.illinois.gov/content/dam/soi/en/web/ides/ides_forms_and_publications/ADJ034F.pdf',
  },
  IN: {
    code: 'IN',
    name: 'Indiana',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    officialForm: 'IN_WORK_SEARCH_LOG',
    officialFormName: 'Work Search Activity Log (DWD)',
    officialFormUrl: 'https://www.in.gov/dA/194d8c26e2/Work-Search-Activity-Log.pdf?language_id=1',
  },
  IA: {
    code: 'IA',
    name: 'Iowa',
    weekEndingDay: 6,
    minActivitiesPerWeek: 4,
    minActivitiesLabel: '4 reemployment activities per week, at least 3 must be job applications',
    officialForm: null,
  },
  KS: {
    code: 'KS',
    name: 'Kansas',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    minActivitiesLabel: '3 activities per week, at least 2 must be applications or resumes sent',
    officialForm: null,
  },
  KY: {
    code: 'KY',
    name: 'Kentucky',
    weekEndingDay: 6,
    minActivitiesPerWeek: 5,
    minActivitiesLabel: '5, of which 3 must be submitted applications or interviews',
    officialForm: null,
  },
  LA: {
    code: 'LA',
    name: 'Louisiana',
    weekEndingDay: 6,
    minActivitiesPerWeek: 5,
    minActivitiesLabel: '5 for claims filed on/after Jan 4, 2026 (3 before)',
    officialForm: null,
  },
  ME: { code: 'ME', name: 'Maine', weekEndingDay: 6, minActivitiesPerWeek: 1, officialForm: null },
  MD: {
    code: 'MD',
    name: 'Maryland',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    minActivitiesLabel: '3, at least 1 must be a direct job contact',
    officialForm: null,
  },
  MA: {
    code: 'MA',
    name: 'Massachusetts',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    officialForm: 'MA_FORM_1750',
    officialFormName: 'Form 1750 — Work Search Activity Log',
    officialFormUrl: 'https://www.mass.gov/doc/work-search-log-english-0/download',
  },
  MI: {
    code: 'MI',
    name: 'Michigan',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    minActivitiesLabel: '3 (effective July 19, 2026)',
    officialForm: 'MI_UIA1583',
    officialFormName: 'UIA 1583 — Record of Work Search',
    officialFormUrl:
      'https://app.leo.state.mi.us/DAM/documents/Work%20Search%20Form%20UIA%201583%204-4-19%20662513%207.pdf',
  },
  MN: {
    code: 'MN',
    name: 'Minnesota',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'no numeric minimum; must be actively seeking suitable employment',
    officialForm: null,
    officialFormName: 'Work Search Record',
    officialFormUrl: 'https://mn.gov/uimn/assets/work-search-record_tcm1068-192634.pdf',
  },
  MS: {
    code: 'MS',
    name: 'Mississippi',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    minActivitiesLabel: '3 employer contacts, at least 1 must be a completed application',
    officialForm: null,
  },
  MO: {
    code: 'MO',
    name: 'Missouri',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    officialForm: null,
  },
  MT: {
    code: 'MT',
    name: 'Montana',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    officialForm: null,
    officialFormName: 'Work Search Log (in the UI Claimant Handbook)',
  },
  NE: {
    code: 'NE',
    name: 'Nebraska',
    weekEndingDay: 6,
    minActivitiesPerWeek: 5,
    minActivitiesLabel: '5 reemployment activities, at least 2 must be applications',
    officialForm: null,
  },
  NV: {
    code: 'NV',
    name: 'Nevada',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'no fixed number; several different work-search activities each week',
    officialForm: 'NV_NUCS4482',
    officialFormName: 'NUCS 4482 — Work Search Record',
    officialFormUrl:
      'https://cms.detr.nv.gov/Content/Media/NUCS_4482_Work_Search_Record_English.pdf',
  },
  NH: {
    code: 'NH',
    name: 'New Hampshire',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'a reasonable weekly search; local NHES office may assign a number',
    officialForm: null,
    officialFormName: 'NHES 0162 — Work Search Log',
    officialFormUrl: 'https://www.nhes.nh.gov/forms/documents/nhes-0162.pdf',
  },
  NJ: {
    code: 'NJ',
    name: 'New Jersey',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'active search for work each week',
    officialForm: 'NJ_WORK_SEARCH_RECORD',
    officialFormName: 'Work Search Record',
    officialFormUrl: 'https://www.nj.gov/labor/myunemployment/assets/pdfs/log.pdf',
  },
  NM: {
    code: 'NM',
    name: 'New Mexico',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    officialForm: 'NM_WORK_SEARCH_LOG',
    officialFormName: 'Work Search Log — For your Personal Records',
    officialFormUrl:
      'https://www.dws.state.nm.us/Portals/0/DM/UI/Regular_Work_Search_Log_Fillable_05112015.pdf',
  },
  NY: {
    code: 'NY',
    name: 'New York',
    weekEndingDay: 0,
    minActivitiesPerWeek: 3,
    officialForm: 'NY_WS5',
    officialFormName: 'WS5 — Work Search Record',
    officialFormUrl: 'https://forms.labor.ny.gov/DEWS/WS5.pdf',
  },
  NC: {
    code: 'NC',
    name: 'North Carolina',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    officialForm: null,
    officialFormName: 'NCCLM 506e — Work Search Record',
  },
  ND: {
    code: 'ND',
    name: 'North Dakota',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'typically 4 job contacts, or the number assigned to the claimant',
    officialForm: 'ND_SFN58789',
    officialFormName: 'SFN 58789 — Job Contacts Record',
    officialFormUrl:
      'https://www.jobsnd.com/sites/www/files/documents/jsnd-documents/uijobcontactsrecordsfn58789.pdf',
  },
  OH: { code: 'OH', name: 'Ohio', weekEndingDay: 6, minActivitiesPerWeek: 2, officialForm: null },
  OK: {
    code: 'OK',
    name: 'Oklahoma',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    minActivitiesLabel: '2 contacts with different employers',
    officialForm: 'OK_OES622',
    officialFormName: 'OES-622 — Work Search Form',
    officialFormUrl: 'https://oklahoma.gov/content/dam/ok/en/oesc/documents/forms/OES-622.pdf',
  },
  OR: {
    code: 'OR',
    name: 'Oregon',
    weekEndingDay: 6,
    minActivitiesPerWeek: 5,
    minActivitiesLabel: '5 work-seeking activities, at least 2 direct employer contacts',
    officialForm: null,
    officialFormName: 'Form 2554 — Employment Search Record',
    officialFormUrl: 'https://unemployment.oregon.gov/uploads/docs/FORM2554-EN.pdf',
  },
  PA: {
    code: 'PA',
    name: 'Pennsylvania',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    minActivitiesLabel: '2 job applications + 1 work-search activity from the third week',
    officialForm: 'PA_UC304',
    officialFormName: 'UC-304 — Work Search Record',
    officialFormUrl:
      'https://www.pa.gov/content/dam/copapwp-pagov/en/dli/documents/uc/uc-forms/uc-304.pdf',
  },
  RI: {
    code: 'RI',
    name: 'Rhode Island',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    minActivitiesLabel: '3 activities, including at least 1 application to a suitable employer',
    officialForm: null,
    officialFormName: 'Work Search Activity Log',
    officialFormUrl:
      'https://dlt.ri.gov/sites/g/files/xkgbur571/files/2025-09/Work%20Search%20Log%20.pdf',
  },
  SC: {
    code: 'SC',
    name: 'South Carolina',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    minActivitiesLabel: '2 job searches per week, completed within the SCWOS portal',
    officialForm: null,
  },
  SD: {
    code: 'SD',
    name: 'South Dakota',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    officialForm: 'SD_FORM66',
    officialFormName: 'Form 66 — Employer Contacts / Job Search',
    officialFormUrl:
      'https://dlr.sd.gov/workforce_services/wioa/wioa_manual/workforce_form66_jobsearch.pdf',
  },
  TN: {
    code: 'TN',
    name: 'Tennessee',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    officialForm: 'TN_TUC_LOG',
    officialFormName: 'TUC Work Search Log',
  },
  TX: {
    code: 'TX',
    name: 'Texas',
    weekEndingDay: 6,
    minActivitiesPerWeek: 1,
    minActivitiesLabel: 'varies by county; TWC mails each claimant their minimum (commonly 3)',
    officialForm: 'TX_BN900E',
    officialFormName: 'BN900E — Work Search Activity Log',
    officialFormUrl:
      'https://www.twc.texas.gov/sites/default/files/ui/docs/work-search-log-twc.pdf',
  },
  UT: { code: 'UT', name: 'Utah', weekEndingDay: 6, minActivitiesPerWeek: 4, officialForm: null },
  VT: {
    code: 'VT',
    name: 'Vermont',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    officialForm: null,
    officialFormName: 'B-82 — Claimant Work Search Report',
  },
  VA: {
    code: 'VA',
    name: 'Virginia',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    minActivitiesLabel: '2 unless VEC advises otherwise',
    officialForm: null,
    officialFormName: 'Work Search Record (provided by VEC; no public download)',
  },
  WA: {
    code: 'WA',
    name: 'Washington',
    weekEndingDay: 6,
    minActivitiesPerWeek: 3,
    minActivitiesLabel: '3 employer contacts and/or approved WorkSource activities',
    officialForm: 'WA_EMS10313',
    officialFormName: 'EMS 10313 — Job-search log',
    officialFormUrl: 'https://esd.wa.gov/sites/default/files/2024-11/ESD-job-search-log.pdf',
  },
  WV: {
    code: 'WV',
    name: 'West Virginia',
    weekEndingDay: 6,
    minActivitiesPerWeek: 4,
    officialForm: 'WV_WORK_SEARCH_LOG',
    officialFormName: 'Work Search Activity Log',
    officialFormUrl:
      'https://workforcewv.org/wp-content/uploads/2026/04/Work-Search-Activity-Log-Rev.-02.26.pdf',
  },
  WI: {
    code: 'WI',
    name: 'Wisconsin',
    weekEndingDay: 6,
    minActivitiesPerWeek: 4,
    officialForm: null,
    officialFormName: 'UCB-12 — Work Search Action Log',
  },
  WY: {
    code: 'WY',
    name: 'Wyoming',
    weekEndingDay: 6,
    minActivitiesPerWeek: 2,
    officialForm: null,
  },
};

export function stateSpec(code: StateCode): StateWorkSearchSpec {
  const spec = WORK_SEARCH_STATES[code];
  return spec.officialForm && !hasFormTemplate(spec.officialForm)
    ? { ...spec, officialForm: null }
    : spec;
}

/** All jurisdictions sorted by display name, for the state selector. */
export const WORK_SEARCH_STATE_LIST: StateWorkSearchSpec[] = Object.values(WORK_SEARCH_STATES)
  .map(({ code }) => stateSpec(code))
  .sort((a, b) => a.name.localeCompare(b.name));

export function isStateCode(value: string): value is StateCode {
  return Object.prototype.hasOwnProperty.call(WORK_SEARCH_STATES, value);
}
