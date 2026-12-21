import { useEffect, useRef } from 'react';
import type { PDFDocumentProxy, TextLayer } from 'pdfjs-dist';
import { loadPdfJs } from './pdfjsLoader';
import './pdfTextLayer.css';

/**
 * A drawn page's own words, invisible and laid over its picture, so they can be
 * hovered, selected and copied. Screen readers get the page's text in reading
 * order from {@link PdfPages} instead.
 */
export function PdfTextLayer({
  doc,
  pageNumber,
  width,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  width: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = ref.current;
    if (!container || width <= 0) return;
    let cancelled = false;
    let layer: TextLayer | null = null;
    void (async () => {
      const [pdfjs, page] = await Promise.all([loadPdfJs(), doc.getPage(pageNumber)]);
      const textContentSource = await page.getTextContent();
      if (cancelled) return;
      const scale = width / page.getViewport({ scale: 1 }).width;
      container.style.setProperty('--total-scale-factor', String(scale));
      layer = new pdfjs.TextLayer({
        textContentSource,
        container,
        viewport: page.getViewport({ scale }),
      });
      await layer.render();
    })().catch(() => {
      // Without it the page is still a readable picture.
    });
    return () => {
      cancelled = true;
      layer?.cancel();
      container.replaceChildren();
    };
  }, [doc, pageNumber, width]);
  return <div ref={ref} aria-hidden data-text-runs="" className="rstudio-file__words" />;
}
