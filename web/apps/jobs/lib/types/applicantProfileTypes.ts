// --- Assisted Auto-Apply: the applicant profile vault ---

/** A language the candidate speaks, as forms ask for it. */
export interface ProfileLanguage {
  language: string;
  /** Free text, e.g. "Native", "Fluent", "Conversational". */
  proficiency: string;
}

/** A certification for forms that list them. */
export interface ProfileCertification {
  name: string;
  issuer: string;
  /** A four-digit year, or ''. */
  year: string;
}

/**
 * Vault fields beyond the contact block (Phase 2.4). The server keeps them in
 * the profile's extra and reports them at the top level; any may be empty.
 */
export interface ApplicantVaultFields {
  firstName?: string;
  lastName?: string;
  preferredName?: string;
  /** e.g. "2 weeks". */
  noticePeriod?: string;
  languages?: ProfileLanguage[];
  certifications?: ProfileCertification[];
}

export interface ApplicantProfile extends ApplicantVaultFields {
  profileId: string;
  fullName: string;
  email: string;
  phone: string;
  location: string;
  address: string;
  workAuthorized: boolean | null;
  needsSponsorship: boolean | null;
  willingToRelocate: boolean | null;
  salaryExpectation: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  gender: string;
  veteranStatus: string;
  disabilityStatus: string;
  // Migration 405. Dates are YYYY-MM-DD or ''; null numbers and booleans are "not given".
  employmentStatus?: EmploymentStatus;
  startMode?: StartMode;
  startDate?: string;
  dateOfBirth?: string;
  addressLine2?: string;
  city?: string;
  region?: string;
  postalCode?: string;
  country?: string;
  nationality?: string;
  raceEthnicity?: string;
  sexualOrientation?: string;
  transgender?: string;
  authorizedCountries?: string[];
  securityClearance?: string;
  driversLicense?: boolean | null;
  compCurrency?: string;
  currentSalary?: number | null;
  expectedBonus?: number | null;
  wantsEquity?: boolean | null;
  gpa?: number | null;
  gpaScale?: number | null;
  /** Read-only: the photo has its own endpoint. */
  hasPhoto?: boolean;
  extra?: Record<string, unknown>;
  applyInboxLocalPart?: string;
  applyInboxAddress?: string;
  applyInboxEnabled?: boolean;
  createdAt: string;
  updatedAt: string;
}

type EmploymentStatus = '' | 'employed' | 'unemployed' | 'student' | 'freelance';
type StartMode = '' | 'asap' | 'date';
