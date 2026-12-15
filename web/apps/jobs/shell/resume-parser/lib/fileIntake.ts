import { countOf, formatCount, formatDecimal, formatList } from '@linearbits/sdk/ui';
import { formatMetricLabel } from './resumeUtils';
import type { FileFormatDescriptor } from './types';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Every format the browser extractors read (`../extract`). */
export const SUPPORTED_FORMATS: FileFormatDescriptor[] = [
  {
    id: 'pdf',
    label: 'PDF',
    extensions: ['pdf'],
    mimeTypes: ['application/pdf'],
    maxBytes: MAX_UPLOAD_BYTES,
    description: 'Portable Document Format',
    limitations: [
      'PDFs must contain selectable text; image-only scans need OCR first.',
      'Password-protected PDFs are rejected.',
    ],
  },
  {
    id: 'docx',
    label: 'Word',
    extensions: ['docx'],
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    maxBytes: MAX_UPLOAD_BYTES,
    description: 'Microsoft Word document',
    limitations: [
      'Legacy .doc files must be converted to .docx first.',
      'Password-protected documents are rejected.',
    ],
  },
  {
    id: 'odt',
    label: 'OpenDocument',
    extensions: ['odt'],
    mimeTypes: ['application/vnd.oasis.opendocument.text'],
    maxBytes: MAX_UPLOAD_BYTES,
    description: 'OpenDocument text file',
    limitations: [],
  },
  {
    id: 'rtf',
    label: 'Rich Text',
    extensions: ['rtf'],
    mimeTypes: ['application/rtf', 'text/rtf'],
    maxBytes: MAX_UPLOAD_BYTES,
    description: 'Rich Text Format',
    limitations: [],
  },
  {
    id: 'html',
    label: 'HTML',
    extensions: ['html', 'htm'],
    mimeTypes: ['text/html'],
    maxBytes: MAX_UPLOAD_BYTES,
    description: 'HTML document',
    limitations: [],
  },
  {
    id: 'markdown',
    label: 'Markdown',
    extensions: ['md', 'markdown'],
    mimeTypes: ['text/markdown'],
    maxBytes: MAX_UPLOAD_BYTES,
    description: 'Markdown text file',
    limitations: [],
  },
  {
    id: 'txt',
    label: 'Plain text',
    extensions: ['txt'],
    mimeTypes: ['text/plain'],
    maxBytes: MAX_UPLOAD_BYTES,
    description: 'Plain text file',
    limitations: [],
  },
];

export interface IntakeErrorCopy {
  title: string;
  message: string;
  code: string;
  canRetry: boolean;
}

export interface FileValidationResult {
  format: FileFormatDescriptor | null;
  error: IntakeErrorCopy | null;
}

function extensionFromName(name: string): string {
  const parts = name.toLowerCase().split('.');
  return parts.length > 1 ? (parts.at(-1) ?? '') : '';
}

function normalizeExtension(value: string): string {
  return value.trim().toLowerCase().replace(/^\./, '');
}

export function findFileFormat(
  file: { name: string; type?: string },
  formats: FileFormatDescriptor[],
): FileFormatDescriptor | null {
  const extension = extensionFromName(file.name);
  const byExtension = formats.find((format) =>
    format.extensions.some((value) => normalizeExtension(value) === extension),
  );
  if (byExtension) return byExtension;
  const mediaType = file.type?.toLowerCase().split(';')[0]?.trim();
  if (!mediaType) return null;
  return (
    formats.find((format) => format.mimeTypes.some((value) => value.toLowerCase() === mediaType)) ??
    null
  );
}

export function buildAcceptAttribute(formats: FileFormatDescriptor[]): string {
  const values = new Set<string>();
  formats.forEach((format) => {
    format.extensions.forEach((extension) => values.add(`.${normalizeExtension(extension)}`));
    format.mimeTypes.forEach((mimeType) => values.add(mimeType));
  });
  return Array.from(values).join(',');
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${formatCount(bytes)} B`;
  if (bytes < 1024 * 1024) return `${formatDecimal(bytes / 1024, bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${formatDecimal(bytes / (1024 * 1024), bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function extensionNames(formats: FileFormatDescriptor[]): string[] {
  return Array.from(
    new Set(formats.flatMap((format) => format.extensions.map(normalizeExtension))),
  ).map((extension) => extension.toUpperCase());
}

/** "PDF, DOCX, TXT": the compact list under the upload button. */
export function formatExtensionList(formats: FileFormatDescriptor[]): string {
  return extensionNames(formats).join(', ');
}

export function validateIntakeFile(
  file: { name: string; size: number; type?: string },
  formats: FileFormatDescriptor[],
  maxUploadBytes: number,
): FileValidationResult {
  const format = findFileFormat(file, formats);
  if (!format) {
    return {
      format: null,
      error: {
        title: 'Unsupported file type',
        message: `Choose ${formatList(extensionNames(formats), 'or')}.`,
        code: 'UNSUPPORTED_FORMAT',
        canRetry: false,
      },
    };
  }
  const globalLimit =
    Number.isFinite(maxUploadBytes) && maxUploadBytes >= 0
      ? maxUploadBytes
      : Number.POSITIVE_INFINITY;
  const formatLimit =
    Number.isFinite(format.maxBytes) && format.maxBytes >= 0
      ? format.maxBytes
      : Number.POSITIVE_INFINITY;
  const limit = Math.min(globalLimit, formatLimit);
  if (file.size > limit) {
    return {
      format,
      error: {
        title: 'File is too large',
        message: `${file.name} is ${formatFileSize(file.size)}. ${format.label} files can be up to ${formatFileSize(limit)}.`,
        code: 'FILE_TOO_LARGE',
        canRetry: false,
      },
    };
  }
  if (file.size === 0) {
    return {
      format,
      error: {
        title: 'File is empty',
        message: 'Choose a résumé that contains readable text.',
        code: 'EMPTY_FILE',
        canRetry: false,
      },
    };
  }
  return { format, error: null };
}

export function extractionErrorCopy(error: {
  code?: string;
  message?: string;
  formatId?: string;
}): IntakeErrorCopy {
  const code = (error.code || '').toUpperCase();
  const message = (error.message || '').toLowerCase();
  const formatId = (error.formatId || '').toLowerCase();
  if (code.includes('SPOOFED') || code.includes('FORMAT_MISMATCH')) {
    return {
      title: 'File type does not match its contents',
      message:
        'Re-export the résumé from its original editor, or choose a file with the correct extension.',
      code: code || 'SPOOFED_FORMAT',
      canRetry: false,
    };
  }
  if (code.includes('INVALID_ENCODING') || code.includes('BAD_ENCODING')) {
    return {
      title: 'Text encoding could not be read',
      message:
        'Re-export the résumé from its original editor using a standard text encoding, then choose the new copy.',
      code: code || 'INVALID_ENCODING',
      canRetry: false,
    };
  }
  if (
    code.includes('NO_TEXT') ||
    code.includes('EMPTY_TEXT') ||
    message.includes('no extractable text') ||
    message.includes('no readable text') ||
    message.includes('scanned')
  ) {
    return {
      title: 'No readable text found',
      message:
        formatId === 'pdf'
          ? 'Export a PDF with selectable text, choose another copy, or paste the résumé text below.'
          : 'Re-export the document from its original editor, choose another copy, or paste the résumé text below.',
      code: code || 'NO_TEXT',
      canRetry: false,
    };
  }
  if (code.includes('SCANNED') && formatId === 'pdf') {
    return {
      title: 'No selectable PDF text found',
      message: 'Export a text-based PDF, choose another copy, or paste the résumé text below.',
      code,
      canRetry: false,
    };
  }
  if (code.includes('ENCRYPT') || message.includes('encrypted') || message.includes('password')) {
    return {
      title: 'Document is protected',
      message: 'Remove the password or encryption, save a new copy, and try again.',
      code: code || 'ENCRYPTED_DOCUMENT',
      canRetry: false,
    };
  }
  if (code.includes('CORRUPT') || message.includes('corrupt') || message.includes('malformed')) {
    return {
      title: 'Document could not be read',
      message:
        'The file may be damaged. Re-export it from the original editor and try the new copy.',
      code: code || 'CORRUPT_DOCUMENT',
      canRetry: false,
    };
  }
  if (code.includes('TOO_LARGE') || code.includes('OVERSIZE') || message.includes('too large')) {
    return {
      title: 'File is too large',
      message: 'Choose a smaller export or paste the résumé text below.',
      code: code || 'FILE_TOO_LARGE',
      canRetry: false,
    };
  }
  if (code.includes('UNSUPPORTED') || message.includes('unsupported')) {
    return {
      title: 'Unsupported file type',
      message: 'Choose a supported file type or paste the text below.',
      code: code || 'UNSUPPORTED_FORMAT',
      canRetry: false,
    };
  }
  return {
    title: 'Extraction did not finish',
    message: error.message || 'This file could not be read. Try again or paste the text below.',
    code: code || 'EXTRACTION_FAILED',
    canRetry: true,
  };
}

export function preferredExtractionMetrics(metrics: Record<string, number>): [string, number][] {
  const priority = ['pageCount', 'pages', 'wordCount', 'words', 'characterCount', 'characters'];
  return Object.entries(metrics)
    .sort(([left], [right]) => {
      const leftRank = priority.indexOf(left);
      const rightRank = priority.indexOf(right);
      return (
        (leftRank < 0 ? priority.length : leftRank) - (rightRank < 0 ? priority.length : rightRank)
      );
    })
    .slice(0, 3);
}

const METRIC_NOUNS: Readonly<Record<string, string>> = {
  pages: 'page',
  pageCount: 'page',
  words: 'word',
  wordCount: 'word',
  characters: 'character',
  characterCount: 'character',
  paragraphs: 'paragraph',
  tables: 'table',
  links: 'link',
};

/** One extraction metric for people: "2 pages", "1 table", "614 words". */
export function formatExtractionMetric(key: string, value: number): string {
  const noun = METRIC_NOUNS[key];
  return noun
    ? countOf(value, noun)
    : `${formatCount(value)} ${formatMetricLabel(key).toLowerCase()}`;
}
