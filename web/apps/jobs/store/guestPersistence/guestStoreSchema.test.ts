/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { clearGuestApplications, createGuestApplicationByJobId } from './applicationsStore';
import { clearGuestAnswers } from './answersStore';
import { clearGuestCoverLetters } from './coverLettersStore';
import {
  GUEST_STORE_SCHEMA_VERSION,
  loadGuestStoreItems,
  parseGuestStoreItems,
  toGuestStoreBlob,
} from './guestStorePersistence';
import { clearGuestResumes } from './resumesStore';
import { clearLocalSavedSearches } from './savedSearchesLocal';
import { emptyResumeMapping } from './resumesStore';
import {
  isValidApplication,
  isValidAnswer,
  isValidCoverLetter,
  isValidResume,
  isValidSavedSearch,
} from './validators';

const TS = '2026-01-01T00:00:00.000Z';

function validApplication(id = 'app-1') {
  return {
    id,
    jobId: 'job-1',
    status: 'saved' as const,
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    appliedAt: null,
    createdAt: TS,
    updatedAt: TS,
  };
}

function validResume(id = 'resume-1') {
  return {
    id,
    title: 'My resume',
    originalFilename: 'resume.pdf',
    contentType: 'application/pdf',
    mapping: emptyResumeMapping(),
    isPublic: false,
    createdAt: TS,
    updatedAt: TS,
  };
}

function validAnswer(id = 'answer-1') {
  return {
    id,
    category: 'general' as const,
    question: 'Why?',
    answer: 'Because.',
    isDefault: false,
    createdAt: TS,
    updatedAt: TS,
  };
}

function validCoverLetter(id = 'letter-1') {
  return {
    id,
    jobId: null,
    title: 'Cover letter',
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    body: 'Hello',
    tone: 'professional',
    createdAt: TS,
    updatedAt: TS,
  };
}

function validSavedSearch(id = 'search-1') {
  return {
    id,
    name: 'Remote roles',
    filter: { q: 'engineer' },
    createdAt: TS,
  };
}

describe('guest store schema helpers', () => {
  it('ignores bare arrays with no schema blob', () => {
    expect(parseGuestStoreItems([validApplication('good')], isValidApplication)).toEqual([]);
  });

  it('reads versioned blobs and drops invalid items', () => {
    const parsed = parseGuestStoreItems(
      {
        schemaVersion: GUEST_STORE_SCHEMA_VERSION,
        items: [validResume('ok'), { title: 'missing id' }],
      },
      isValidResume,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.id).toBe('ok');
  });

  it('accepts persisted resume parser provenance and rejects malformed metadata', () => {
    const diagnostics = {
      parserId: 'layout-v1',
      engine: 'python',
      diagnostics: {
        confidence: 0.91,
        recognizedSections: ['skills'],
        missingFields: [],
        warnings: [],
        metrics: { sectionCount: 1 },
      },
      producedAt: TS,
    };
    expect(
      isValidResume({
        ...validResume(),
        parseStatus: 'ready',
        parseMode: 'python',
        parseError: '',
        parseDiagnostics: diagnostics,
      }),
    ).toBe(true);
    expect(isValidResume({ ...validResume(), parseStatus: 'invented' })).toBe(false);
    expect(
      isValidResume({
        ...validResume(),
        parseDiagnostics: { ...diagnostics, diagnostics: { confidence: 'high' } },
      }),
    ).toBe(false);
  });

  it('keeps the first copy of a row two tabs wrote twice', () => {
    const first = { ...validApplication('dup'), notes: 'first' };
    const parsed = parseGuestStoreItems(
      { schemaVersion: GUEST_STORE_SCHEMA_VERSION, items: [first, validApplication('dup')] },
      isValidApplication,
    );
    expect(parsed).toEqual([first]);
  });

  it('returns empty list for corrupt root payloads', () => {
    expect(parseGuestStoreItems('nope', isValidApplication)).toEqual([]);
    expect(parseGuestStoreItems({ schemaVersion: 1 }, isValidApplication)).toEqual([]);
    expect(parseGuestStoreItems({ schemaVersion: 1, items: 'bad' }, isValidApplication)).toEqual(
      [],
    );
  });

  it('writes schemaVersion 1 blobs', () => {
    expect(toGuestStoreBlob([validAnswer()])).toEqual({
      schemaVersion: 1,
      items: [validAnswer()],
    });
  });
});

describe('guest persistence stores tolerate corrupt localStorage', () => {
  beforeEach(() => {
    localStorage.clear();
    clearGuestApplications();
    clearGuestResumes();
    clearGuestCoverLetters();
    clearGuestAnswers();
    clearLocalSavedSearches();
  });

  it('applicationsStore load does not throw on corrupt JSON or invalid rows', () => {
    localStorage.setItem(STORAGE_KEYS.GUEST_APPLICATIONS, '{not json');
    expect(() =>
      loadGuestStoreItems(STORAGE_KEYS.GUEST_APPLICATIONS, isValidApplication),
    ).not.toThrow();
    expect(loadGuestStoreItems(STORAGE_KEYS.GUEST_APPLICATIONS, isValidApplication)).toEqual([]);

    localStorage.setItem(
      STORAGE_KEYS.GUEST_APPLICATIONS,
      JSON.stringify({ schemaVersion: 1, items: [validApplication(), { id: 42 }] }),
    );
    expect(loadGuestStoreItems(STORAGE_KEYS.GUEST_APPLICATIONS, isValidApplication)).toHaveLength(
      1,
    );
  });

  it('resumesStore load does not throw on corrupt JSON or invalid rows', () => {
    localStorage.setItem(STORAGE_KEYS.GUEST_RESUMES, '[]]');
    expect(() => loadGuestStoreItems(STORAGE_KEYS.GUEST_RESUMES, isValidResume)).not.toThrow();
    expect(loadGuestStoreItems(STORAGE_KEYS.GUEST_RESUMES, isValidResume)).toEqual([]);

    localStorage.setItem(
      STORAGE_KEYS.GUEST_RESUMES,
      JSON.stringify({ schemaVersion: 1, items: [validResume(), { id: 'x' }] }),
    );
    expect(loadGuestStoreItems(STORAGE_KEYS.GUEST_RESUMES, isValidResume)).toHaveLength(1);
  });

  it('answersStore and coverLettersStore filter invalid rows', () => {
    localStorage.setItem(
      STORAGE_KEYS.GUEST_ANSWERS,
      JSON.stringify({ schemaVersion: 0, items: [validAnswer(), { id: 'bad' }] }),
    );
    expect(loadGuestStoreItems(STORAGE_KEYS.GUEST_ANSWERS, isValidAnswer)).toHaveLength(1);

    localStorage.setItem(
      STORAGE_KEYS.GUEST_COVER_LETTERS,
      JSON.stringify({ schemaVersion: 1, items: [validCoverLetter(), null] }),
    );
    expect(loadGuestStoreItems(STORAGE_KEYS.GUEST_COVER_LETTERS, isValidCoverLetter)).toHaveLength(
      1,
    );
  });

  it('savedSearchesLocal filters invalid rows via shared storage helper', () => {
    localStorage.setItem(
      STORAGE_KEYS.HUB_SAVED_SEARCHES,
      JSON.stringify({
        schemaVersion: 1,
        items: [validSavedSearch(), { id: 'x', name: 'No filter' }],
      }),
    );
    expect(() =>
      loadGuestStoreItems(STORAGE_KEYS.HUB_SAVED_SEARCHES, isValidSavedSearch),
    ).not.toThrow();
    expect(loadGuestStoreItems(STORAGE_KEYS.HUB_SAVED_SEARCHES, isValidSavedSearch)).toHaveLength(
      1,
    );
  });

  it('persists schemaVersion 1 blobs on save', () => {
    clearGuestApplications();
    createGuestApplicationByJobId('job-1', 'Engineer', 'Acme');
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.GUEST_APPLICATIONS) ?? 'null');
    expect(raw.schemaVersion).toBe(GUEST_STORE_SCHEMA_VERSION);
    expect(Array.isArray(raw.items)).toBe(true);
    expect(raw.items).toHaveLength(1);
  });
});
