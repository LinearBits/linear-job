import type { AnswerCategory, ApplicationStatus } from '@jobs/lib/types/jobTypes';
import type {
  GuestResumeMapping,
  LocalAnswer,
  LocalApplication,
  LocalCoverLetter,
  LocalResume,
} from './types';
import type { LocalSavedSearch } from './types';

const APPLICATION_STATUSES = new Set<ApplicationStatus>([
  'saved',
  'applied',
  'interviewing',
  'offer',
  'accepted',
  'rejected',
  'withdrawn',
  'tentative',
  'no_response',
]);

const ANSWER_CATEGORIES = new Set<AnswerCategory>([
  'general',
  'work_auth',
  'compensation',
  'relocation',
  'motivation',
  'eeo',
]);

const SAVED_SEARCH_CADENCES = new Set<NonNullable<LocalSavedSearch['cadence']>>([
  'instant',
  'hourly',
  'daily',
  'off',
]);

const RESUME_PARSE_STATUSES = new Set(['processing', 'ready', 'needs_review', 'failed']);
const RESUME_PARSE_MODES = new Set(['ai', 'basic', 'python', 'hybrid']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isOptionalOwner(value: unknown): boolean {
  return value === undefined || isString(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every(isFiniteNumber);
}

function isValidResumeParseDiagnostics(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.diagnostics)) return false;
  const diagnostics = value.diagnostics;
  if (
    !isString(value.parserId) ||
    !isString(value.engine) ||
    !isString(value.producedAt) ||
    (value.parserName !== undefined && !isString(value.parserName)) ||
    (value.parserKind !== undefined && !isString(value.parserKind)) ||
    (value.durationMs !== undefined &&
      (!isFiniteNumber(value.durationMs) || value.durationMs < 0)) ||
    !isFiniteNumber(diagnostics.confidence) ||
    diagnostics.confidence < 0 ||
    diagnostics.confidence > 1 ||
    !isStringArray(diagnostics.recognizedSections) ||
    !isStringArray(diagnostics.missingFields) ||
    !isStringArray(diagnostics.warnings) ||
    !isNumberRecord(diagnostics.metrics)
  ) {
    return false;
  }
  if (value.extraction === undefined) return true;
  if (!isRecord(value.extraction) || !isString(value.extraction.source)) return false;
  const extraction = value.extraction;
  return (
    (extraction.formatId === undefined || isString(extraction.formatId)) &&
    (extraction.mediaType === undefined || isString(extraction.mediaType)) &&
    (extraction.sizeBytes === undefined ||
      (isFiniteNumber(extraction.sizeBytes) && extraction.sizeBytes >= 0)) &&
    (extraction.truncated === undefined || isBoolean(extraction.truncated)) &&
    (extraction.warnings === undefined || isStringArray(extraction.warnings)) &&
    (extraction.metrics === undefined || isNumberRecord(extraction.metrics))
  );
}

function isValidResumeMapping(value: unknown): value is GuestResumeMapping {
  if (!isRecord(value)) return false;
  if (!isRecord(value.contact)) return false;
  const contact = value.contact;
  if (
    !isString(contact.name) ||
    !isString(contact.email) ||
    !isString(contact.phone) ||
    !isString(contact.location) ||
    !isStringArray(contact.links)
  ) {
    return false;
  }
  if (!isString(value.summary)) return false;
  if (!Array.isArray(value.skills)) return false;
  if (!Array.isArray(value.experience)) return false;
  if (!Array.isArray(value.projects)) return false;
  if (!Array.isArray(value.education)) return false;
  if (!Array.isArray(value.certifications)) return false;
  return true;
}

export function isValidApplication(value: unknown): value is LocalApplication {
  if (!isRecord(value)) return false;
  return (
    isString(value.id) &&
    isString(value.jobId) &&
    isString(value.status) &&
    APPLICATION_STATUSES.has(value.status as ApplicationStatus) &&
    (value.archived === undefined || typeof value.archived === 'boolean') &&
    (value.historyReviewedAt === undefined || isString(value.historyReviewedAt)) &&
    isString(value.notes) &&
    isStringOrNull(value.resumeId) &&
    isStringOrNull(value.resumeVariantId) &&
    isString(value.jobTitle) &&
    isString(value.jobCompany) &&
    (value.manualEntry === undefined || value.manualEntry === true) &&
    (value.sourceUrl === undefined || isString(value.sourceUrl)) &&
    (value.capturedLocation === undefined || isString(value.capturedLocation)) &&
    isStringOrNull(value.appliedAt) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    isOptionalOwner(value.ownerProfileId) &&
    (value.priority === undefined || isString(value.priority)) &&
    (value.leadSource === undefined || isString(value.leadSource)) &&
    (value.employmentType === undefined || isString(value.employmentType)) &&
    (value.contractType === undefined || isString(value.contractType)) &&
    (value.workMode === undefined || isString(value.workMode)) &&
    (value.compMin === undefined || value.compMin === null || isFiniteNumber(value.compMin)) &&
    (value.compMax === undefined || value.compMax === null || isFiniteNumber(value.compMax)) &&
    (value.compCurrency === undefined || isString(value.compCurrency)) &&
    (value.compUnit === undefined || isString(value.compUnit)) &&
    (value.nextFollowUpAt === undefined ||
      value.nextFollowUpAt === null ||
      isString(value.nextFollowUpAt)) &&
    (value.nextAction === undefined || isString(value.nextAction))
  );
}

export function isValidResume(value: unknown): value is LocalResume {
  if (!isRecord(value)) return false;
  return (
    isString(value.id) &&
    isString(value.title) &&
    isString(value.originalFilename) &&
    isString(value.contentType) &&
    isValidResumeMapping(value.mapping) &&
    isBoolean(value.isPublic) &&
    (value.parseStatus === undefined ||
      (isString(value.parseStatus) && RESUME_PARSE_STATUSES.has(value.parseStatus))) &&
    (value.parseMode === undefined ||
      (isString(value.parseMode) && RESUME_PARSE_MODES.has(value.parseMode))) &&
    (value.parseError === undefined || isString(value.parseError)) &&
    (value.parseDiagnostics === undefined ||
      isValidResumeParseDiagnostics(value.parseDiagnostics)) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    isOptionalOwner(value.ownerProfileId)
  );
}

export function isValidAnswer(value: unknown): value is LocalAnswer {
  if (!isRecord(value)) return false;
  return (
    isString(value.id) &&
    isString(value.category) &&
    ANSWER_CATEGORIES.has(value.category as AnswerCategory) &&
    isString(value.question) &&
    isString(value.answer) &&
    isBoolean(value.isDefault) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    isOptionalOwner(value.ownerProfileId)
  );
}

export function isValidCoverLetter(value: unknown): value is LocalCoverLetter {
  if (!isRecord(value)) return false;
  return (
    isString(value.id) &&
    isStringOrNull(value.jobId) &&
    isString(value.title) &&
    isString(value.jobTitle) &&
    isString(value.jobCompany) &&
    isString(value.body) &&
    isString(value.tone) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    isOptionalOwner(value.ownerProfileId)
  );
}

export function isValidSavedSearch(value: unknown): value is LocalSavedSearch {
  if (!isRecord(value)) return false;
  if (!isString(value.id) || !isString(value.name) || !isRecord(value.filter)) return false;
  if (value.resumeId !== undefined && !isString(value.resumeId)) return false;
  if (value.matchFloor !== undefined && typeof value.matchFloor !== 'number') return false;
  if (value.channels !== undefined && !isStringArray(value.channels)) return false;
  if (
    value.cadence !== undefined &&
    !SAVED_SEARCH_CADENCES.has(value.cadence as NonNullable<LocalSavedSearch['cadence']>)
  ) {
    return false;
  }
  if (value.timezone !== undefined && !isString(value.timezone)) return false;
  if (value.dailyCap !== undefined && typeof value.dailyCap !== 'number') return false;
  if (value.active !== undefined && !isBoolean(value.active)) return false;
  if (value.createdAt !== undefined && !isString(value.createdAt)) return false;
  return isOptionalOwner(value.ownerProfileId);
}
