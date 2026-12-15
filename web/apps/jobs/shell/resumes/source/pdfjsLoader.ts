import type * as PdfJs from 'pdfjs-dist';

export type PdfJsModule = typeof PdfJs;

let pdfjs: Promise<PdfJsModule> | null = null;

/**
 * pdf.js and its worker, fetched the first time a PDF is shown: neither is in
 * any route's chunk or the precache. A failed load is forgotten so a retry
 * fetches again.
 */
export function loadPdfJs(): Promise<PdfJsModule> {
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
