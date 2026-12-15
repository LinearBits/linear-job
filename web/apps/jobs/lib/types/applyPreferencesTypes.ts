export type RemotePref = 'any' | 'remote' | 'onsite' | 'hybrid';
export type WorkMode = 'remote' | 'hybrid' | 'on_site';

/** One place to work and the modes wanted there (none = any). */
export interface LocationPref {
  name: string;
  modes: WorkMode[];
  lat?: number;
  lng?: number;
}

export interface ApplyPreferences {
  titles: string[];
  locations: string[];
  remotePref: RemotePref;
  matchFloor: number;
  dailyCap: number;
  sources: string[];
  excludedCompanies: string[];
  autopilotEnabled: boolean;
  // Migration 405. Each filter passes a job that does not state the fact.
  experienceLevels: string[];
  jobTypes: string[];
  contractTypes?: string[];
  industries: string[];
  locationPrefs: LocationPref[];
  radiusKm: number | null;
  minSalary: number | null;
  minHourlyRate?: number | null;
  salaryCurrency: string;
  weeklyGoal?: number;
  updatedAt?: string;
}
