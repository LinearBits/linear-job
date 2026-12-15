import type { ResumeVariant } from '../data/resumesApi';
import type { TailorDraft } from '../studio/useStudioTailor';

/** The formats the server renders (it reads a saved résumé or variant, never the page). */
export type ServerExportFormat = 'pdf' | 'docx' | 'storage';

/**
 * PDF, Word and storage exports while a tailored draft is on the page: an
 * unedited saved variant exports itself; anything else would download the
 * saved résumé under the draft, so those formats wait and say why.
 */
export type DraftExport =
  | { blockedReason: string; exportVariant?: undefined }
  | { blockedReason?: undefined; exportVariant: (format: ServerExportFormat) => void };

const DRAFT_EXPORT_BLOCKED =
  'Apply the tailored draft or save it as a variant to export it as PDF or Word.';

export function draftExportFor(
  draft: TailorDraft | null,
  variants: readonly ResumeVariant[],
  exportVariant: (variant: ResumeVariant, format: ServerExportFormat) => unknown,
): DraftExport | null {
  if (!draft) return null;
  const variant =
    draft.variantId && !draft.edited ? variants.find((v) => v.id === draft.variantId) : undefined;
  if (variant) return { exportVariant: (format) => void exportVariant(variant, format) };
  return { blockedReason: DRAFT_EXPORT_BLOCKED };
}
