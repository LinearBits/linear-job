import type {
  ApplicationLeadFields,
  ApplicationStatus,
  AnswerCategory,
} from '@jobs/lib/types/jobTypes';

interface GuestResumeContact {
  name: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
}

interface GuestResumeBullet {
  text: string;
  tags: string[];
}

interface GuestResumeSkill {
  name: string;
  category: string;
  tags: string[];
  weight: number;
}

interface GuestResumeExperience {
  company: string;
  role: string;
  location?: string;
  start: string;
  end: string;
  current?: boolean;
  bullets: GuestResumeBullet[];
}

interface GuestResumeProject {
  name: string;
  link?: string;
  tags: string[];
  bullets: GuestResumeBullet[];
}

interface GuestResumeEducation {
  school: string;
  degree: string;
  location?: string;
  start: string;
  end: string;
  details: string;
}

type GuestResumeSectionId =
  | 'summary'
  | 'skills'
  | 'experience'
  | 'projects'
  | 'education'
  | 'certifications'
  | 'awards'
  | 'publications'
  | 'languages';

type GuestResumeTextAlignment = 'left' | 'center' | 'right';
type GuestResumeFontFamily = 'serif' | 'sans' | 'mono';
type GuestResumeLineHeight = 'compact' | 'comfortable' | 'relaxed';
type GuestResumePageMargin = 'narrow' | 'standard' | 'wide';
type GuestResumeSectionSpacing = 'tight' | 'standard' | 'airy';
type GuestResumeHeadingStyle = 'rule' | 'plain' | 'accent';

interface GuestResumePresentation {
  accentColor?: string | undefined;
  textColor?: string | undefined;
  headerAlignment?: GuestResumeTextAlignment | undefined;
  sectionOrder?: GuestResumeSectionId[] | undefined;
  sectionAlignments?: Partial<Record<GuestResumeSectionId, GuestResumeTextAlignment>> | undefined;
  sectionBulletStyles?:
    | Partial<Record<GuestResumeSectionId, 'round' | 'square' | 'dash'>>
    | undefined;
  fontFamily?: GuestResumeFontFamily | undefined;
  fontScale?: number | undefined;
  lineHeight?: GuestResumeLineHeight | undefined;
  pageMargin?: GuestResumePageMargin | undefined;
  sectionSpacing?: GuestResumeSectionSpacing | undefined;
  headingStyle?: GuestResumeHeadingStyle | undefined;
  hiddenSections?: GuestResumeSectionId[] | undefined;
  sectionTitles?: Partial<Record<GuestResumeSectionId, string>> | undefined;
  lockedTargets?: string[] | undefined;
}

/** Guest-local resume mapping (mirrors shell resumesApi.ResumeMapping). */
export interface GuestResumeMapping {
  contact: GuestResumeContact;
  summary: string;
  skills: GuestResumeSkill[];
  experience: GuestResumeExperience[];
  projects: GuestResumeProject[];
  education: GuestResumeEducation[];
  /** Legacy bare strings or the structured form (mirrors shell ResumeCertificationEntry). */
  certifications: (string | { name: string; issuer?: string; date?: string; url?: string })[];
  awards?: string[];
  publications?: string[];
  languages?: string[];
  templateId?: string | undefined;
  presentation?: GuestResumePresentation | undefined;
}

type GuestResumeParseStatus = 'processing' | 'ready' | 'needs_review' | 'failed';
type GuestResumeParseMode = 'ai' | 'basic' | 'python' | 'hybrid';

interface GuestResumeParseDiagnostics {
  parserId: string;
  parserName?: string;
  parserKind?: string;
  engine: string;
  diagnostics: {
    confidence: number;
    recognizedSections: string[];
    missingFields: string[];
    warnings: string[];
    metrics: Record<string, number>;
  };
  durationMs?: number;
  extraction?: {
    source: string;
    formatId?: string;
    mediaType?: string;
    sizeBytes?: number;
    truncated?: boolean;
    warnings?: string[];
    metrics?: Record<string, number>;
  };
  producedAt: string;
}

/** Guest-local resume API shape (mirrors shell resumesApi.Resume). */
export interface GuestResumeApi {
  id: string;
  ownerProfileId: string;
  title: string;
  originalFilename: string;
  contentType: string;
  mapping: GuestResumeMapping;
  isPublic: boolean;
  parseStatus?: GuestResumeParseStatus | undefined;
  parseMode?: GuestResumeParseMode | undefined;
  parseError?: string | undefined;
  parseDiagnostics?: GuestResumeParseDiagnostics | undefined;
  createdAt: string;
  updatedAt: string;
}

/** Guest-local resume summary (mirrors shell resumesApi.ResumeSummary). */
export interface GuestResumeSummary {
  id: string;
  title: string;
  originalFilename: string;
  isPublic: boolean;
  parseStatus?: GuestResumeParseStatus | undefined;
  parseMode?: GuestResumeParseMode | undefined;
  parseError?: string | undefined;
  parseConfidence?: number | undefined;
  updatedAt: string;
}

export interface LocalApplication extends ApplicationLeadFields {
  archived?: boolean;
  historyReviewedAt?: string;
  pipelineActivityAt?: string;
  id: string;
  /** The account a sign-in pass left this record on the device for; absent while it is a guest's. */
  ownerProfileId?: string;
  jobId: string;
  status: ApplicationStatus;
  notes: string;
  resumeId: string | null;
  resumeVariantId: string | null;
  jobTitle: string;
  jobCompany: string;
  sourceUrl?: string;
  manualEntry?: true;
  capturedLocation?: string;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LocalResume {
  id: string;
  /** The account a sign-in pass left this record on the device for; absent while it is a guest's. */
  ownerProfileId?: string;
  title: string;
  originalFilename: string;
  contentType: string;
  mapping: GuestResumeMapping;
  isPublic: boolean;
  parseStatus?: GuestResumeParseStatus | undefined;
  parseMode?: GuestResumeParseMode | undefined;
  parseError?: string | undefined;
  parseDiagnostics?: GuestResumeParseDiagnostics | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface GuestPendingCounts {
  applications: number;
  resumes: number;
  coverLetters: number;
  answers: number;
  savedSearches: number;
}

export interface MigrationResult {
  applications: number;
  /** Guest applications whose save failed; they stay on this device for a retry. */
  failedApplications: number;
  resumes: number;
  failedResumes: number;
  retainedResumes: number;
  coverLetters: number;
  /** Guest cover letters whose save failed; they stay on this device for a retry. */
  failedCoverLetters: number;
  answers: number;
  /** Guest answers whose save failed; they stay on this device for a retry. */
  failedAnswers: number;
  savedSearches: number;
  /** Role notes and interview pads saved to the account. */
  notes: number;
  /** Notes whose save failed; they stay on this device, the account's, for a retry. */
  failedNotes: number;
  /** Notes the server refused (too long, too many); they stay on this device until edited. */
  refusedNotes?: number;
  skippedResumes: boolean;
}

export interface LocalCoverLetter {
  id: string;
  /** The account a sign-in pass left this record on the device for; absent while it is a guest's. */
  ownerProfileId?: string;
  jobId: string | null;
  title: string;
  jobTitle: string;
  jobCompany: string;
  body: string;
  tone: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocalAnswer {
  id: string;
  /** The account a sign-in pass left this record on the device for; absent while it is a guest's. */
  ownerProfileId?: string;
  category: AnswerCategory;
  question: string;
  answer: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LocalSavedSearch {
  id: string;
  /** The account a sign-in pass left this search on the device for; absent while it is a guest's. */
  ownerProfileId?: string;
  name: string;
  /** Opaque canonical query blob; legacy rows may still contain JobsFilterState. */
  filter: object;
  resumeId?: string;
  matchFloor?: number;
  channels?: string[];
  cadence?: 'instant' | 'hourly' | 'daily' | 'off';
  timezone?: string;
  dailyCap?: number;
  active?: boolean;
  createdAt?: string;
}
