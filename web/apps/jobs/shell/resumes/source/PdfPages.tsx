import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadPdfJs } from './pdfjsLoader';
import { PdfTextLayer } from './PdfTextLayer';

/** Widest a page is drawn: a US Letter page at 96 dpi. */
const PAGE_MAX_CSS_WIDTH = 816;
/** Résumés run a page or three; past this the rest is a download away. */
const MAX_PAGES = 12;
/** Bitmap ceiling per page, so a large page on a dense screen stays within canvas limits. */
const MAX_CANVAS_PIXELS = 16_000_000;

export type PdfOpenFailure = 'password' | 'unreadable';

/** The width a page is drawn at: the column's, in steps, so a resize redraws only when it matters. */
function useColumnWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const available = Math.min(PAGE_MAX_CSS_WIDTH, Math.max(0, node.clientWidth - 32));
      setWidth(Math.max(240, Math.floor(available / 24) * 24));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function PdfPageCanvas({
  doc,
  pageNumber,
  pageCount,
  width,
  filename,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  pageCount: number;
  width: number;
  filename: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const [text, setText] = useState('');

  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    void (async () => {
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      setRatio(base.height / base.width);
      const canvas = canvasRef.current;
      if (!canvas || width <= 0) return;
      const dpr = Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2);
      let scale = (width / base.width) * dpr;
      const pixels = base.width * base.height * scale * scale;
      if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
      const viewport = page.getViewport({ scale });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      await task.promise;
    })().catch(() => {
      // A cancelled or failed page keeps its blank sheet; the others still draw.
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageNumber, width]);

  // The canvas is a picture: its words go beside it for screen readers. Read
  // once per page, not per redraw.
  useEffect(() => {
    let cancelled = false;
    setText('');
    void (async () => {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      if (cancelled) return;
      setText(pageText(content.items));
    })().catch(() => {
      // No text layer (a scanned page): the page label still names it.
    });
    return () => {
      cancelled = true;
    };
  }, [doc, pageNumber]);

  return (
    <>
      <div className="rstudio-file__paper" style={{ width: width > 0 ? `${width}px` : '100%' }}>
        <canvas
          ref={canvasRef}
          className="rstudio-file__sheet"
          role="img"
          aria-label={`Page ${pageNumber} of ${pageCount} of ${filename}`}
          style={{
            width: width > 0 ? `${width}px` : '100%',
            aspectRatio: ratio ? `1 / ${ratio}` : '8.5 / 11',
          }}
        />
        <PdfTextLayer doc={doc} pageNumber={pageNumber} width={width} />
      </div>
      {text ? (
        <div className="sr-only" data-pdf-page-text={pageNumber}>
          {text}
        </div>
      ) : null}
    </>
  );
}

/** A page's text in reading order: each run's words, a line break where the run ends a line. */
function pageText(items: readonly unknown[]): string {
  return items
    .map((item) => {
      if (!item || typeof item !== 'object' || !('str' in item)) return '';
      const run = item as { str: unknown; hasEOL?: unknown };
      return `${typeof run.str === 'string' ? run.str : ''}${run.hasEOL ? '\n' : ''}`;
    })
    .join('')
    .trim();
}

/**
 * The uploaded PDF drawn page by page with pdf.js — the same in every browser,
 * phones included, where an embedded PDF shows one page or none.
 */
export function PdfPages({
  data,
  filename,
  onFailure,
  initialPage,
}: {
  data: Blob;
  filename: string;
  onFailure: (reason: PdfOpenFailure) => void;
  /** Browse one page at a time for large source documents and links into them. */
  initialPage?: number;
}) {
  const columnRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(initialPage ?? 1);
  const width = useColumnWidth(columnRef);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const failureRef = useRef(onFailure);
  useEffect(() => {
    failureRef.current = onFailure;
  }, [onFailure]);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    setDoc(null);
    void (async () => {
      const pdfjs = await loadPdfJs();
      const bytes = new Uint8Array(await data.arrayBuffer());
      if (cancelled) return;
      const task = pdfjs.getDocument({ data: bytes, enableXfa: false });
      destroy = () => void task.destroy();
      const opened = await task.promise;
      if (cancelled) return;
      setDoc(opened);
    })().catch((error: unknown) => {
      if (cancelled) return;
      const name = error instanceof Error ? error.name : '';
      failureRef.current(name === 'PasswordException' ? 'password' : 'unreadable');
    });
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [data]);

  const pageCount = doc?.numPages ?? 0;
  const single = initialPage !== undefined;
  const current = Math.min(pageCount, Math.max(1, page));
  const shown = single ? 1 : Math.min(pageCount, MAX_PAGES);
  return (
    <div ref={columnRef} className="rstudio-file__pages" aria-busy={!doc}>
      {doc ? (
        <>
          {single && pageCount > 1 ? (
            <div className="flex items-center justify-center gap-3 text-xs tabular-nums">
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                disabled={current <= 1}
                onClick={() => setPage(current - 1)}
              >
                Previous
              </button>
              <span aria-live="polite">
                {current} / {pageCount}
              </span>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                disabled={current >= pageCount}
                onClick={() => setPage(current + 1)}
              >
                Next
              </button>
            </div>
          ) : null}
          {Array.from({ length: shown }, (_, index) => (
            <PdfPageCanvas
              key={single ? current : index}
              doc={doc}
              pageNumber={single ? current : index + 1}
              pageCount={pageCount}
              width={width}
              filename={filename}
            />
          ))}
          {!single && pageCount > shown ? (
            <p className="rstudio-file__note">
              Showing the first {shown} of {pageCount} pages — download the file to see the rest.
            </p>
          ) : null}
        </>
      ) : (
        <p className="rstudio-file__status" role="status">
          Drawing your file…
        </p>
      )}
    </div>
  );
}
