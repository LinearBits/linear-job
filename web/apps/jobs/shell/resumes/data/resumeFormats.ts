/**
 * Accepted résumé intake formats.
 *
 * The server is the source of truth: `GET /api/resumes/formats` reports what the
 * document reader can actually handle right now, which widens to nine formats at
 * 25MB when the hardened extractor is reachable and narrows to PDF/DOCX/TXT at
 * 2MB when it is not. The constants here are only the pre-catalog fallback, so
 * they deliberately describe the narrow case — advertising the wide list before
 * the catalog loads would let someone pick a file the upload then rejects.
 * JSON Resume files never reach the reader: they are data already, so the
 * browser imports them and `withPortableImports` adds them to every list.
 */
import { MAX_RESUME_FILE_BYTES } from '@jobs/lib/resumeLimits';

export interface ResumeFileFormat {
  id: string;
  label: string;
  extensions: string[];
  mimeTypes: string[];
  maxBytes: number;
  description?: string;
  limitations?: string[];
}

export interface ResumeFormatCatalog {
  /** False when the server is serving its narrow built-in list. */
  available: boolean;
  source: 'python' | 'fallback' | string;
  maxUploadBytes: number;
  formats: ResumeFileFormat[];
}

/** What the Go extractors can read unaided — today's guaranteed floor. */
export const FALLBACK_RESUME_FORMATS: ResumeFileFormat[] = [
  {
    id: 'pdf',
    label: 'PDF',
    extensions: ['.pdf'],
    mimeTypes: ['application/pdf'],
    maxBytes: MAX_RESUME_FILE_BYTES,
    description: 'Text-based PDF resumes.',
    limitations: ['Scanned or image-only PDFs cannot be read.'],
  },
  {
    id: 'docx',
    label: 'Word document',
    extensions: ['.docx'],
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    maxBytes: MAX_RESUME_FILE_BYTES,
    description: 'Modern Word documents.',
    limitations: ['Legacy .doc files are not supported.'],
  },
  {
    id: 'txt',
    label: 'Plain text',
    extensions: ['.txt'],
    mimeTypes: ['text/plain'],
    maxBytes: MAX_RESUME_FILE_BYTES,
    description: 'UTF-8 plain text.',
  },
  {
    id: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown'],
    mimeTypes: ['text/markdown'],
    maxBytes: MAX_RESUME_FILE_BYTES,
    description: 'UTF-8 Markdown.',
  },
];

/**
 * What the intake reads in the browser, whatever the server's reader can do: a
 * JSON Resume export becomes a résumé without an upload.
 * No MIME types: a file is only treated as one by its extension, which is how
 * the intake decides to import rather than upload it. `maxBytes` 0 defers to
 * the catalog's ceiling.
 */
const PORTABLE_IMPORT_FORMATS: ResumeFileFormat[] = [
  {
    id: 'json-resume',
    label: 'JSON Resume',
    extensions: ['.json'],
    mimeTypes: [],
    maxBytes: 0,
  },
];

/**
 * Everything the intake accepts: the server catalog plus the browser imports
 * it does not already list. Every accepted-type message and `accept`
 * attribute derives from this, so none can drift from what really works.
 */
export function withPortableImports(formats: readonly ResumeFileFormat[]): ResumeFileFormat[] {
  const listed = new Set(formats.flatMap((format) => format.extensions));
  const extra = PORTABLE_IMPORT_FORMATS.map((format) => ({
    ...format,
    extensions: format.extensions.filter((extension) => !listed.has(extension)),
  })).filter((format) => format.extensions.length > 0);
  return [...formats, ...extra];
}

export const FALLBACK_RESUME_FORMAT_CATALOG: ResumeFormatCatalog = {
  available: false,
  source: 'fallback',
  maxUploadBytes: MAX_RESUME_FILE_BYTES,
  formats: FALLBACK_RESUME_FORMATS,
};

export function normalizeExtension(filename: string): string {
  const index = filename.lastIndexOf('.');
  if (index <= 0 || index === filename.length - 1) return '';
  return filename.slice(index).toLowerCase();
}

/** Extension wins over the browser-reported MIME type, which is unreliable. */
export function findFileFormat(
  file: { name: string; type: string },
  formats: readonly ResumeFileFormat[],
): ResumeFileFormat | null {
  const extension = normalizeExtension(file.name);
  if (extension) {
    const byExtension = formats.find((format) => format.extensions.includes(extension));
    if (byExtension) return byExtension;
  }
  const mimeType = file.type.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mimeType) return null;
  return formats.find((format) => format.mimeTypes.includes(mimeType)) ?? null;
}

/** The `accept` attribute for a file input, derived from the live catalog. */
export function buildAcceptAttribute(formats: readonly ResumeFileFormat[]): string {
  const tokens = new Set<string>();
  for (const format of formats) {
    format.extensions.forEach((extension) => tokens.add(extension));
    format.mimeTypes.forEach((mimeType) => tokens.add(mimeType));
  }
  return [...tokens].join(',');
}

/** How an extension reads in a sentence; one name per format ("Markdown", not "MD, MARKDOWN"). */
const EXTENSION_NAMES: Record<string, string> = {
  '.md': 'Markdown',
  '.markdown': 'Markdown',
  '.htm': 'HTML',
  '.json': 'JSON',
};

function extensionNames(formats: readonly ResumeFileFormat[]): string[] {
  const seen = new Set<string>();
  for (const format of formats) {
    for (const extension of format.extensions) {
      seen.add(EXTENSION_NAMES[extension] ?? extension.replace('.', '').toUpperCase());
    }
  }
  return [...seen];
}

/** Compact list for supporting text: "PDF, DOCX, TXT". */
export function formatExtensionList(formats: readonly ResumeFileFormat[]): string {
  return extensionNames(formats).join(', ');
}

/**
 * Conjunction list for prose: "PDF, DOCX, or TXT". Sentences read badly with a
 * bare comma list, and this wording is asserted by the intake tests.
 */
export function formatExtensionSentence(formats: readonly ResumeFileFormat[]): string {
  const names = extensionNames(formats);
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, or ${names[names.length - 1]}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)}MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export interface IntakeValidationError {
  code: 'unsupported_format' | 'empty_file' | 'file_too_large';
  message: string;
}

/**
 * Pre-flight check so an obviously bad file never costs a round trip.
 *
 * The effective ceiling is the tighter of the global limit and the format's own,
 * because a catalog may cap one format below the overall maximum.
 */
export function validateIntakeFile(
  file: File,
  formats: readonly ResumeFileFormat[],
  maxUploadBytes: number,
): IntakeValidationError | null {
  const format = findFileFormat(file, formats);
  if (!format) {
    return {
      code: 'unsupported_format',
      message: `“${file.name}” isn’t a file we can read. Choose a ${formatExtensionSentence(formats)} résumé.`,
    };
  }
  if (file.size === 0) {
    return { code: 'empty_file', message: 'This file is empty. Choose a résumé with content.' };
  }
  const limit = Math.min(maxUploadBytes, format.maxBytes || maxUploadBytes);
  if (file.size > limit) {
    return {
      code: 'file_too_large',
      message: `This file is ${formatFileSize(file.size)}. Résumé files must be ${formatFileSize(limit)} or smaller — export a lighter copy (fewer images) and try again.`,
    };
  }
  return null;
}
