import type { ExtractResponse, FileFormatDescriptor } from '../lib/types';
import { ExtractionError } from './errors';
import { htmlToText } from './html';
import { rtfToText } from './rtf';

export { ExtractionError } from './errors';

const MAX_EXTRACTED_CHARACTERS = 400_000;

/** Collapses blank runs, trims each line, and drops trailing blank lines. */
export function normalizeExtractedText(value: string): string {
  const lines: string[] = [];
  let blank = false;
  for (const raw of value
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')) {
    const line = raw.replace(/^[ \t]+|[ \t]+$/g, '');
    if (line) {
      lines.push(line);
      blank = false;
    } else if (lines.length > 0 && !blank) {
      lines.push('');
      blank = true;
    }
  }
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
  return lines.join('\n');
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

function asciiPrefix(bytes: Uint8Array, length: number): string {
  return String.fromCharCode(...bytes.subarray(0, length));
}

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Refuses a file whose bytes contradict its extension (a renamed PDF, a legacy .doc). */
export function checkSignature(formatId: string, bytes: Uint8Array): void {
  const head = asciiPrefix(bytes, 1024);
  if (formatId === 'pdf') {
    if (!head.includes('%PDF-')) {
      throw new ExtractionError('SPOOFED_FORMAT', 'The file content is not a PDF.');
    }
  } else if (formatId === 'docx' || formatId === 'odt') {
    if (startsWith(bytes, OLE)) {
      throw new ExtractionError(
        'ENCRYPTED_DOCUMENT',
        'Encrypted or legacy Word containers are not supported; upload an unprotected .docx.',
      );
    }
    if (!startsWith(bytes, ZIP)) {
      throw new ExtractionError('SPOOFED_FORMAT', 'The file content is not a document archive.');
    }
  } else if (formatId === 'rtf') {
    if (!/^\s*\{\\rtf/.test(head)) {
      throw new ExtractionError('SPOOFED_FORMAT', 'The file content is not Rich Text.');
    }
  } else if (startsWith(bytes, ZIP) || startsWith(bytes, OLE) || head.startsWith('%PDF-')) {
    throw new ExtractionError('SPOOFED_FORMAT', 'The file content is a binary document, not text.');
  }
}

/** UTF-8 (with or without BOM), UTF-16 with BOM, or Windows-1252 as a last resort. */
export function decodeText(bytes: Uint8Array): {
  readonly text: string;
  readonly warnings: string[];
} {
  if (startsWith(bytes, [0xff, 0xfe]))
    return { text: new TextDecoder('utf-16le').decode(bytes), warnings: [] };
  if (startsWith(bytes, [0xfe, 0xff]))
    return { text: new TextDecoder('utf-16be').decode(bytes), warnings: [] };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), warnings: [] };
  } catch {
    return {
      text: new TextDecoder('windows-1252').decode(bytes),
      warnings: ['The file is not UTF-8; it was read as Windows-1252 text.'],
    };
  }
}

async function readBytes(file: Blob): Promise<ArrayBuffer> {
  try {
    return await file.arrayBuffer();
  } catch {
    throw new ExtractionError('CORRUPT_DOCUMENT', 'The file could not be read.');
  }
}

/**
 * Text of a résumé file, extracted entirely in this browser tab: nothing is
 * uploaded. PDF (pdf.js), Word and OpenDocument (their XML), RTF, HTML,
 * Markdown, and plain text.
 */
export async function extractResumeFile(
  file: File,
  format: FileFormatDescriptor,
  signal?: AbortSignal,
): Promise<ExtractResponse> {
  const buffer = await readBytes(file);
  signal?.throwIfAborted();
  const bytes = new Uint8Array(buffer);
  checkSignature(format.id, bytes);

  let raw = '';
  let warnings: string[] = [];
  let metrics: Record<string, number> = {};
  if (format.id === 'pdf') {
    const { extractPdf } = await import('./pdf');
    ({ text: raw, metrics } = await extractPdf(buffer));
  } else if (format.id === 'docx') {
    const { extractDocx } = await import('./office');
    ({ text: raw, metrics } = await extractDocx(buffer));
  } else if (format.id === 'odt') {
    const { extractOdt } = await import('./office');
    ({ text: raw, metrics } = await extractOdt(buffer));
  } else {
    const decoded = decodeText(bytes);
    warnings = decoded.warnings;
    raw =
      format.id === 'rtf'
        ? rtfToText(decoded.text)
        : format.id === 'html'
          ? htmlToText(decoded.text)
          : decoded.text;
  }
  signal?.throwIfAborted();

  const text = normalizeExtractedText(raw);
  if (text.length > MAX_EXTRACTED_CHARACTERS) {
    throw new ExtractionError('FILE_TOO_LARGE', 'The extracted text is too large.');
  }
  if (!text.trim()) {
    throw new ExtractionError(
      'NO_TEXT',
      format.id === 'pdf'
        ? 'No selectable text was found; the PDF may be an image-only scan.'
        : 'No readable text was found in the document.',
    );
  }
  if (text.length < 80) {
    warnings.push('Very little text was extracted; verify the result against the source document.');
  }
  return {
    file: {
      name: file.name,
      formatId: format.id,
      mediaType: format.mimeTypes[0] ?? (file.type || 'application/octet-stream'),
      sizeBytes: file.size,
    },
    text,
    warnings,
    metrics: {
      ...metrics,
      characters: text.length,
      words: text.match(/\S+/g)?.length ?? 0,
    },
  };
}
