import type { StateCode } from './stateRegistry';
import researchJson from './research/state-work-search-research.json';

export interface StateResearchInfo {
  stateCode: StateCode;
  stateName: string;
  agencyName: string;
  portalUrl: string;
  requiresWorkSearchLog: boolean;
  minActivitiesRule: string;
  ownLogAllowed: boolean;
  auditRetention: string;
  recommendedColumns: string[];
  acceptableActivities: string[];
  notes: string;
}

const STATE_NAME_TO_CODE: Record<string, StateCode> = {
  Alabama: 'AL',
  Alaska: 'AK',
  Arizona: 'AZ',
  Arkansas: 'AR',
  California: 'CA',
  Colorado: 'CO',
  Connecticut: 'CT',
  Delaware: 'DE',
  'District of Columbia': 'DC',
  Florida: 'FL',
  Georgia: 'GA',
  Hawaii: 'HI',
  Idaho: 'ID',
  Illinois: 'IL',
  Indiana: 'IN',
  Iowa: 'IA',
  Kansas: 'KS',
  Kentucky: 'KY',
  Louisiana: 'LA',
  Maine: 'ME',
  Maryland: 'MD',
  Massachusetts: 'MA',
  Michigan: 'MI',
  Minnesota: 'MN',
  Mississippi: 'MS',
  Missouri: 'MO',
  Montana: 'MT',
  Nebraska: 'NE',
  Nevada: 'NV',
  'New Hampshire': 'NH',
  'New Jersey': 'NJ',
  'New Mexico': 'NM',
  'New York': 'NY',
  'North Carolina': 'NC',
  'North Dakota': 'ND',
  Ohio: 'OH',
  Oklahoma: 'OK',
  Oregon: 'OR',
  Pennsylvania: 'PA',
  'Rhode Island': 'RI',
  'South Carolina': 'SC',
  'South Dakota': 'SD',
  Tennessee: 'TN',
  Texas: 'TX',
  Utah: 'UT',
  Vermont: 'VT',
  Virginia: 'VA',
  Washington: 'WA',
  'West Virginia': 'WV',
  Wisconsin: 'WI',
  Wyoming: 'WY',
};

const STATE_PORTAL_MAP: Record<StateCode, { agency: string; url: string; retention: string }> = {
  AL: {
    agency: 'Alabama Department of Labor (ADOL)',
    url: 'https://labor.alabama.gov',
    retention: '1 year',
  },
  AK: {
    agency: 'Alaska Department of Labor and Workforce Development',
    url: 'https://labor.alaska.gov/unemployment',
    retention: '1 year',
  },
  AZ: {
    agency: 'Arizona Department of Economic Security (DES)',
    url: 'https://des.az.gov',
    retention: '2 years',
  },
  AR: {
    agency: 'Arkansas Division of Workforce Services (ADWS)',
    url: 'https://dws.arkansas.gov',
    retention: '1 year',
  },
  CA: {
    agency: 'California Employment Development Department (EDD)',
    url: 'https://edd.ca.gov/en/unemployment',
    retention: '2 years',
  },
  CO: {
    agency: 'Colorado Department of Labor and Employment (CDLE)',
    url: 'https://cdle.colorado.gov',
    retention: '2 years',
  },
  CT: {
    agency: 'Connecticut Department of Labor (CTDOL)',
    url: 'https://portal.ct.gov/dol',
    retention: '2 years',
  },
  DE: {
    agency: 'Delaware Department of Labor (DDOL)',
    url: 'https://labor.delaware.gov',
    retention: '1 year',
  },
  DC: {
    agency: 'DC Department of Employment Services (DOES)',
    url: 'https://does.dc.gov',
    retention: '1 year',
  },
  FL: {
    agency: 'FloridaCommerce (Florida Reemployment Assistance)',
    url: 'https://floridajobs.org',
    retention: '2 years',
  },
  GA: {
    agency: 'Georgia Department of Labor (GDOL)',
    url: 'https://dol.georgia.gov',
    retention: '2 years',
  },
  HI: {
    agency: 'Hawaii Department of Labor and Industrial Relations (DLIR)',
    url: 'https://labor.hawaii.gov/ui',
    retention: '1 year',
  },
  ID: { agency: 'Idaho Department of Labor', url: 'https://labor.idaho.gov', retention: '1 year' },
  IL: {
    agency: 'Illinois Department of Employment Security (IDES)',
    url: 'https://ides.illinois.gov',
    retention: '1 year',
  },
  IN: {
    agency: 'Indiana Department of Workforce Development (DWD)',
    url: 'https://www.in.gov/dwd',
    retention: '1 year',
  },
  IA: {
    agency: 'Iowa Workforce Development (IWD)',
    url: 'https://workforce.iowa.gov',
    retention: '1 year',
  },
  KS: {
    agency: 'Kansas Department of Labor (KDOL)',
    url: 'https://www.dol.ks.gov',
    retention: '1 year',
  },
  KY: {
    agency: 'Kentucky Office of Unemployment Insurance (KY UI)',
    url: 'https://kcc.ky.gov',
    retention: '1 year',
  },
  LA: {
    agency: 'Louisiana Workforce Commission (LWC)',
    url: 'https://www.louisianaworks.net',
    retention: '1 year',
  },
  ME: {
    agency: 'Maine Department of Labor (MDOL)',
    url: 'https://www.maine.gov/labor',
    retention: '1 year',
  },
  MD: {
    agency: 'Maryland Department of Labor (BEACON UI)',
    url: 'https://www.dllr.state.md.us',
    retention: '1 year',
  },
  MA: {
    agency: 'Massachusetts Department of Unemployment Assistance (DUA)',
    url: 'https://www.mass.gov/orgs/department-of-unemployment-assistance',
    retention: '1 year',
  },
  MI: {
    agency: 'Michigan Unemployment Insurance Agency (UIA)',
    url: 'https://www.michigan.gov/leo/bureaus-agencies/uia',
    retention: '1 year',
  },
  MN: {
    agency: 'Minnesota Unemployment Insurance Program (MN UI)',
    url: 'https://uimn.org',
    retention: '1 year',
  },
  MS: {
    agency: 'Mississippi Department of Employment Security (MDES)',
    url: 'https://mdes.ms.gov',
    retention: '1 year',
  },
  MO: {
    agency: 'Missouri Division of Employment Security (DES)',
    url: 'https://labor.mo.gov/des',
    retention: '1 year',
  },
  MT: {
    agency: 'Montana Department of Labor & Industry (DLI)',
    url: 'https://dli.mt.gov',
    retention: '1 year',
  },
  NE: {
    agency: 'Nebraska Department of Labor (NDOL)',
    url: 'https://dol.nebraska.gov',
    retention: '1 year',
  },
  NV: {
    agency: 'Nevada Department of Employment, Training & Rehab (DETR)',
    url: 'https://detr.nv.gov',
    retention: '1 year',
  },
  NH: {
    agency: 'New Hampshire Employment Security (NHES)',
    url: 'https://www.nhes.nh.gov',
    retention: '1 year',
  },
  NJ: {
    agency: 'New Jersey Department of Labor and Workforce Development',
    url: 'https://nj.gov/labor',
    retention: '1 year',
  },
  NM: {
    agency: 'New Mexico Department of Workforce Solutions (NMDWS)',
    url: 'https://www.dws.state.nm.us',
    retention: '1 year',
  },
  NY: {
    agency: 'New York State Department of Labor (NYSDOL)',
    url: 'https://dol.ny.gov/unemployment',
    retention: '1 year',
  },
  NC: {
    agency: 'North Carolina Division of Employment Security (DES)',
    url: 'https://des.nc.gov',
    retention: '1 year',
  },
  ND: {
    agency: 'Job Service North Dakota (JSND)',
    url: 'https://www.jobsnd.com',
    retention: '1 year',
  },
  OH: {
    agency: 'Ohio Department of Job and Family Services (ODJFS)',
    url: 'https://jfs.ohio.gov',
    retention: '1 year',
  },
  OK: {
    agency: 'Oklahoma Employment Security Commission (OESC)',
    url: 'https://oklahoma.gov/oesc',
    retention: '1 year',
  },
  OR: {
    agency: 'Oregon Employment Department (OED)',
    url: 'https://unemployment.oregon.gov',
    retention: '1 year',
  },
  PA: {
    agency: 'Pennsylvania Department of Labor & Industry (L&I)',
    url: 'https://www.dli.pa.gov',
    retention: '2 years',
  },
  RI: {
    agency: 'Rhode Island Department of Labor and Training (DLT)',
    url: 'https://dlt.ri.gov',
    retention: '1 year',
  },
  SC: {
    agency: 'South Carolina Department of Employment and Workforce (DEW)',
    url: 'https://dew.sc.gov',
    retention: '1 year',
  },
  SD: {
    agency: 'South Dakota Department of Labor and Regulation',
    url: 'https://dlr.sd.gov',
    retention: '1 year',
  },
  TN: {
    agency: 'Tennessee Department of Labor & Workforce Development',
    url: 'https://www.tn.gov/workforce',
    retention: '1 year',
  },
  TX: {
    agency: 'Texas Workforce Commission (TWC)',
    url: 'https://www.twc.texas.gov/programs/unemployment-benefits',
    retention: '1 year',
  },
  UT: {
    agency: 'Utah Department of Workforce Services (DWS)',
    url: 'https://jobs.utah.gov',
    retention: '1 year',
  },
  VT: {
    agency: 'Vermont Department of Labor (VDOL)',
    url: 'https://labor.vermont.gov',
    retention: '1 year',
  },
  VA: {
    agency: 'Virginia Employment Commission (VEC)',
    url: 'https://www.vec.virginia.gov',
    retention: '1 year',
  },
  WA: {
    agency: 'Washington Employment Security Department (ESD)',
    url: 'https://esd.wa.gov',
    retention: '1 year',
  },
  WV: { agency: 'WorkForce West Virginia', url: 'https://workforcewv.org', retention: '1 year' },
  WI: {
    agency: 'Wisconsin Department of Workforce Development (DWD)',
    url: 'https://dwd.wisconsin.gov/ui',
    retention: '1 year',
  },
  WY: {
    agency: 'Wyoming Department of Workforce Services (DWS)',
    url: 'https://dws.wyo.gov',
    retention: '1 year',
  },
};

const COMMON_ACTIVITIES = [
  'Submitting job applications or résumés online, by email, or in person',
  'Attending interviews with employers or recruiters (in person, phone, or video)',
  'Attending job fairs, hiring expos, and career networking events',
  'Participating in reemployment services, webinars, or workshop sessions',
  'Connecting directly with recruiters, hiring managers, or placement agencies',
];

const RESEARCH_INDEX: Readonly<Partial<Record<StateCode, StateResearchInfo>>> =
  Object.fromEntries(
    researchJson.states.flatMap((raw): Array<[StateCode, StateResearchInfo]> => {
      const code = STATE_NAME_TO_CODE[raw.state];
      if (!code) return [];
      const portal = STATE_PORTAL_MAP[code] ?? {
        agency: `${raw.state} Unemployment Agency`,
        url: 'https://www.careeronestop.org',
        retention: '1 year',
      };
      return [
        [
          code,
          {
            stateCode: code,
            stateName: raw.state,
            agencyName: portal.agency,
            portalUrl: portal.url,
            requiresWorkSearchLog: raw.requiresWorkSearchLog,
            minActivitiesRule: raw.minActivitiesPerWeek,
            ownLogAllowed: raw.ownLogAllowed,
            auditRetention: portal.retention,
            recommendedColumns: raw.logColumns || [],
            acceptableActivities: COMMON_ACTIVITIES,
            notes: raw.notes,
          },
        ],
      ];
    }),
  );

export function getStateResearch(code: StateCode): StateResearchInfo {
  const info = RESEARCH_INDEX[code];
  if (info) return info;
  return {
    stateCode: code,
    stateName: code,
    agencyName: `${code} Department of Labor`,
    portalUrl: 'https://www.careeronestop.org',
    requiresWorkSearchLog: true,
    minActivitiesRule: 'Varies by state',
    ownLogAllowed: true,
    auditRetention: '1 year',
    recommendedColumns: ['date', 'employer name', 'contact method', 'result'],
    acceptableActivities: COMMON_ACTIVITIES,
    notes: '',
  };
}
