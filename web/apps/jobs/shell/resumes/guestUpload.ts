import {
  createGuestResume,
  deleteGuestResume,
  emptyResumeMapping,
  localResumeToApi,
  saveGuestResumeFile,
} from '@jobs/store/guestPersistence';
import {
  previewResumeMapping,
  rememberGuestSourceLayout,
  type Resume,
  type ResumeMapping,
  type ResumeSourceLayout,
} from './data/resumesApi';
import { extractionErrorCopy } from './data/resumeIntakeErrors';

/**
 * A new guest draft keeps its file's look: the measured template and
 * presentation, with the mapping's own presentation keys (parsed section
 * titles and order) winning.
 */
function adoptSourceLook(
  mapping: ResumeMapping,
  layout: ResumeSourceLayout | null | undefined,
): ResumeMapping {
  if (!layout?.presentation || !layout.templateId) return mapping;
  return {
    ...mapping,
    templateId: mapping.templateId || layout.templateId,
    presentation: { ...layout.presentation, ...(mapping.presentation ?? {}) },
  };
}

/**
 * Store a resume on-device for guests, seeding the mapping via the server
 * preview parser (no cloud persistence). Falls back to an empty mapping if
 * preview is unavailable so the file is still kept for later sign-in sync.
 */
export async function createGuestResumeFromFile(
  file: File,
  opts?: { title?: string },
): Promise<Resume> {
  const title = opts?.title?.trim() || file.name.replace(/\.[^.]+$/, '') || 'Uploaded résumé';
  const contentType = file.type || 'application/octet-stream';

  let mapping = emptyResumeMapping();
  let parseMode: Resume['parseMode'] | undefined;
  let parseStatus: Resume['parseStatus'] | undefined;
  let parseError: string | undefined;
  let sourceLayout: ResumeSourceLayout | null | undefined;

  const preview = await previewResumeMapping(file, { title });
  if (preview.ok) {
    sourceLayout = preview.preview.sourceLayout;
    mapping = adoptSourceLook(
      preview.preview.mapping ?? emptyResumeMapping(),
      preview.preview.sourceLayout,
    );
    parseMode = preview.preview.parseMode || 'basic';
    // Prefer the guidance keyed off the server's error family: the raw message
    // is written for logs, while this copy tells the user what to do next.
    parseError = preview.preview.parseErrorCode
      ? extractionErrorCopy(preview.preview.parseErrorCode, preview.preview.parseError).message
      : preview.preview.parseError || undefined;
    parseStatus = parseError ? 'failed' : 'ready';
  }

  const local = createGuestResume({
    title,
    originalFilename: file.name,
    contentType,
    mapping,
    parseMode,
    parseStatus,
    parseError,
  });
  try {
    await saveGuestResumeFile(local.id, file);
  } catch (error) {
    deleteGuestResume(local.id);
    throw error;
  }
  if (sourceLayout?.pages?.length) rememberGuestSourceLayout(local.id, sourceLayout);

  return {
    ...localResumeToApi(local),
    parseMode,
    parseStatus,
    parseError,
  };
}
