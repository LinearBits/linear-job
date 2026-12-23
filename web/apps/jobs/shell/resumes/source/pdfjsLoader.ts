import type * as PdfJs from 'pdfjs-dist';

export type PdfJsModule = typeof PdfJs;

/**
 * pdf.js and its worker, fetched the first time a PDF is shown: neither is in
 * any route's chunk or the precache. ESM caches both dynamic imports.
 */
export async function loadPdfJs(): Promise<PdfJsModule> {
  const [lib, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  return lib;
}
