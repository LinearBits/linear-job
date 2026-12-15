import type * as PdfJs from 'pdfjs-dist';
import { ExtractionError } from './errors';

type PdfJsModule = typeof PdfJs;

const MAX_PDF_PAGES = 60;

let pdfjs: Promise<PdfJsModule> | null = null;

/** pdf.js and its worker, fetched on the first PDF; a failed load is retried next time. */
function loadPdfJs(): Promise<PdfJsModule> {
  pdfjs ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
    .then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    })
    .catch((error: unknown) => {
      pdfjs = null;
      throw error;
    });
  return pdfjs;
}

export interface PdfTextRun {
  readonly str: string;
  /** `[a, b, c, d, e, f]`: e/f place the baseline, a–d scale it. */
  readonly transform: readonly number[];
  readonly width: number;
  readonly hasEOL?: boolean | undefined;
}

/**
 * One page's text in content-stream order (the order the author's tool wrote
 * it, which keeps a column together): a baseline move starts a new line, a gap
 * wider than a space adds one, and a jump larger than a line adds a blank line.
 */
export function assemblePdfText(runs: readonly PdfTextRun[]): string {
  const lines: string[] = [];
  let line = '';
  let lastY: number | null = null;
  let lastEnd: number | null = null;
  let lastSize = 10;
  let pendingBreak = false;

  for (const run of runs) {
    const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = run.transform;
    const size = Math.max(Math.hypot(c, d), Math.hypot(a, b), 1);
    if (run.str === '' && !run.hasEOL) continue;
    const moved = lastY !== null && Math.abs(y - lastY) > Math.min(size, lastSize) * 0.5;
    if (pendingBreak || moved) {
      lines.push(line);
      if (lastY !== null && Math.abs(y - lastY) > Math.max(size, lastSize) * 1.8) lines.push('');
      line = '';
      lastEnd = null;
    }
    pendingBreak = false;
    if (run.str) {
      const gap = lastEnd === null ? 0 : x - lastEnd;
      if (line && gap > size * 0.15 && !/\s$/.test(line) && !/^\s/.test(run.str)) {
        line += gap > size * 2 ? '   ' : ' ';
      }
      line += run.str;
      lastEnd = x + run.width;
      lastY = y;
      lastSize = size;
    }
    if (run.hasEOL) pendingBreak = true;
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

export async function extractPdf(data: ArrayBuffer): Promise<{
  readonly text: string;
  readonly metrics: Record<string, number>;
}> {
  const lib = await loadPdfJs();
  const task = lib.getDocument({ data: new Uint8Array(data), enableXfa: false });
  try {
    let document: PdfJs.PDFDocumentProxy;
    try {
      document = await task.promise;
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'PasswordException') {
        throw new ExtractionError(
          'ENCRYPTED_DOCUMENT',
          'Password-protected PDFs are not supported.',
        );
      }
      throw new ExtractionError('CORRUPT_DOCUMENT', 'The PDF structure is corrupt.');
    }
    if (document.numPages > MAX_PDF_PAGES) {
      throw new ExtractionError('FILE_TOO_LARGE', 'The PDF contains too many pages.');
    }
    const parts: string[] = [];
    const seenLinks = new Set<string>();
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const runs = content.items.flatMap((item): PdfTextRun[] =>
        'str' in item
          ? [{ str: item.str, transform: item.transform, width: item.width, hasEOL: item.hasEOL }]
          : [],
      );
      const pageText = assemblePdfText(runs).trim();
      if (pageText) parts.push(pageText);
      const annotations: unknown[] = await page.getAnnotations();
      for (const annotation of annotations) {
        const url =
          typeof annotation === 'object' && annotation !== null && 'url' in annotation
            ? String((annotation as { url?: unknown }).url ?? '').trim()
            : '';
        if (url && /^https?:/i.test(url) && !seenLinks.has(url) && !pageText.includes(url)) {
          seenLinks.add(url);
          parts.push(url);
        }
      }
      page.cleanup();
    }
    return { text: parts.join('\n\n'), metrics: { pages: document.numPages } };
  } finally {
    void task.destroy();
  }
}
