import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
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
  const runtime = useAppRuntime();
  const ref = useRef<HTMLDivElement>(null);
  const layerQuery = useQuery(
    {
      queryKey: ['resumes', 'pdf-text-layer', doc.fingerprints?.[0] ?? '', pageNumber, width],
      enabled: width > 0,
      queryFn: async ({ signal }) => {
        const container = ref.current;
        if (!container || width <= 0) return null;
        const [pdfjs, page] = await Promise.all([loadPdfJs(), doc.getPage(pageNumber)]);
        const textContentSource = await page.getTextContent();
        if (signal.aborted) return null;
        const scale = width / page.getViewport({ scale: 1 }).width;
        container.replaceChildren();
        container.style.setProperty('--total-scale-factor', String(scale));
        const layer: TextLayer = new pdfjs.TextLayer({
          textContentSource,
          container,
          viewport: page.getViewport({ scale }),
        });
        signal.addEventListener('abort', () => layer.cancel(), { once: true });
        await layer.render().catch(() => undefined);
        return layer;
      },
      staleTime: Infinity,
      gcTime: 0,
      retry: false,
    },
    runtime.queryClient,
  );
  useEffect(() => {
    const container = ref.current;
    const layer = layerQuery.data;
    return () => {
      layer?.cancel();
      container?.replaceChildren();
    };
  }, [layerQuery.data]);
  return <div ref={ref} aria-hidden data-text-runs="" className="rstudio-file__words" />;
}
