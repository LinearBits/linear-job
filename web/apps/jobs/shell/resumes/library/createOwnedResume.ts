import {
  createGuestResume,
  emptyResumeMapping,
  localResumeToApi,
} from '@jobs/store/guestPersistence';
import { createResumeFromMapping, type Resume } from '../data/resumesApi';
import { formatResumeAiError } from '../formatResumeAiError';

export const LIMIT_REACHED_COPY =
  'You’ve reached your résumé limit. Delete a résumé before adding another.';

type NewResumeSource = Pick<Resume, 'title' | 'originalFilename' | 'contentType' | 'mapping'>;

export type OwnedResumeResult = { ok: true; resume: Resume } | { ok: false; error: string };

/**
 * Mints a new source résumé the viewer owns — on this device for guests, in
 * their account otherwise — holding exactly `source.mapping`.
 */
export async function createOwnedResume(
  source: NewResumeSource,
  useLocal: boolean,
  failure: string,
): Promise<OwnedResumeResult> {
  try {
    if (useLocal) {
      const local = createGuestResume({
        title: source.title,
        originalFilename: source.originalFilename,
        contentType: source.contentType || 'application/octet-stream',
        mapping: source.mapping,
        isPublic: false,
      });
      return { ok: true, resume: localResumeToApi(local) };
    }
    const res = await createResumeFromMapping({ title: source.title, mapping: source.mapping });
    return res.ok ? res : { ok: false, error: formatResumeAiError(res.error) };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error && error.message === 'resume_limit_reached'
          ? LIMIT_REACHED_COPY
          : failure,
    };
  }
}

/** "Make a copy" of an existing résumé (one of the viewer's, or a public one). */
export function copySourceOf(resume: Resume): NewResumeSource {
  return {
    title: `${resume.title} (my copy)`,
    originalFilename: resume.originalFilename,
    contentType: resume.contentType,
    mapping: resume.mapping,
  };
}

/** "Start blank": every section empty, ready to fill in. */
export function blankSource(): NewResumeSource {
  return {
    title: 'Untitled résumé',
    originalFilename: '',
    contentType: 'text/plain',
    mapping: { ...emptyResumeMapping(), templateId: 'modern' },
  };
}
