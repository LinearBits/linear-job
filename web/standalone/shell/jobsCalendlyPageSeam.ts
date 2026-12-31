/**
 * Lazy-only host seam for the embedded scheduling surface (`CalendlyPage`).
 * Never co-locate lightweight helpers here so dynamic imports stay code-split.
 */
export { CalendlyPage } from '../surfaces/career/calendly/CalendlyPage';
