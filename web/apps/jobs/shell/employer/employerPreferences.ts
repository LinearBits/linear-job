import { safeLocalStorage } from '@/lib/persistence/safeStorage';
import type { ApplicantStage } from '@jobs/platform/api/employerApi';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';

export interface CandidateSavedView {
  id: string;
  name: string;
  query: string;
  jobId: string;
  stage: ApplicantStage | '';
  assigneeId: string;
}

function isStage(value: unknown): value is ApplicantStage | '' {
  return (
    value === '' ||
    value === 'new' ||
    value === 'screening' ||
    value === 'interview' ||
    value === 'offer' ||
    value === 'hired' ||
    value === 'rejected' ||
    value === 'withdrawn'
  );
}

function normalizeView(value: unknown): CandidateSavedView | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<CandidateSavedView>;
  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.name !== 'string' ||
    typeof candidate.query !== 'string' ||
    typeof candidate.jobId !== 'string' ||
    typeof candidate.assigneeId !== 'string' ||
    !isStage(candidate.stage)
  ) {
    return null;
  }
  const name = candidate.name.trim().slice(0, 60);
  if (!name) return null;
  return {
    id: candidate.id.slice(0, 100),
    name,
    query: candidate.query.slice(0, 200),
    jobId: candidate.jobId.slice(0, 100),
    stage: candidate.stage,
    assigneeId: candidate.assigneeId.slice(0, 100),
  };
}

export function loadCandidateViews(organizationId: string): CandidateSavedView[] {
  const storage = safeLocalStorage();
  if (!storage) return [];
  try {
    const parsed = JSON.parse(
      storage.getItem(STORAGE_KEYS.EMPLOYER_CANDIDATE_VIEWS(organizationId)) ?? '[]',
    );
    return Array.isArray(parsed)
      ? parsed
          .flatMap((value) => {
            const normalized = normalizeView(value);
            return normalized ? [normalized] : [];
          })
          .slice(0, 12)
      : [];
  } catch {
    return [];
  }
}

export function saveCandidateViews(
  organizationId: string,
  views: CandidateSavedView[],
): CandidateSavedView[] {
  const normalized = views
    .flatMap((value) => {
      const item = normalizeView(value);
      return item ? [item] : [];
    })
    .slice(0, 12);
  try {
    safeLocalStorage()?.setItem(
      STORAGE_KEYS.EMPLOYER_CANDIDATE_VIEWS(organizationId),
      JSON.stringify(normalized),
    );
  } catch {
    // Full or blocked storage: the views last for this visit.
  }
  return normalized;
}
