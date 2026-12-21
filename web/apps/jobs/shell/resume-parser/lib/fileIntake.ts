import type { FileFormatDescriptor } from './types';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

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
